const Employee = require('../models/Employee');
const MonthlySummary = require('../models/MonthlySummary');
const ViolationRecord = require('../models/ViolationRecord');
const ApiError = require('../utils/ApiError');
const asyncHandler = require('../utils/asyncHandler');
const { isValidPeriod, comparePeriods } = require('../utils/period');
const { getActor } = require('../middleware/auth');
const { recalculateAllHistoricalSummaries } = require('../services/analysisService');
const { recordAudit } = require('../services/auditService');

/**
 * GET /api/employees
 * Search, sort, filter historical Master Excel employees.
 */
const listEmployees = asyncHandler(async (req, res) => {
  const { search = '', department = '', sortBy = 'totalHistoricalViolations', sortOrder = 'desc' } = req.query;
  const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
  const limit = Math.min(200, Math.max(1, Number.parseInt(req.query.limit, 10) || 50));

  const filter = {};
  if (search.trim()) {
    const regex = new RegExp(search.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    filter.$or = [{ employeeId: regex }, { name: regex }, { vehicleNumber: regex }, { department: regex }];
  }
  if (department.trim()) {
    filter.department = department.trim();
  }

  const allowedSort = new Set(['employeeId', 'name', 'department', 'totalHistoricalViolations', 'highestRecordedSpeed', 'lastSeenPeriod']);
  const sortField = allowedSort.has(sortBy) ? sortBy : 'totalHistoricalViolations';
  const dir = sortOrder === 'asc' ? 1 : -1;

  const [employees, total] = await Promise.all([
    Employee.find(filter)
      .sort({ [sortField]: dir })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
    Employee.countDocuments(filter),
  ]);

  res.json({
    success: true,
    page,
    limit,
    total,
    employees,
  });
});

/**
 * GET /api/employees/:employeeId/history
 * Full monthly & transaction history for an employee ID.
 */
const getEmployeeHistory = asyncHandler(async (req, res) => {
  const employeeId = String(req.params.employeeId || '').trim().toUpperCase();
  const [employee, monthlySummaries, records] = await Promise.all([
    Employee.findOne({ employeeId }).lean(),
    MonthlySummary.find({ employeeId }).sort({ period: 1 }).lean(),
    ViolationRecord.find({ employeeId }).sort({ period: -1, violationDate: -1 }).limit(200).lean(),
  ]);

  if (!employee && !monthlySummaries.length) {
    throw ApiError.notFound(`No historical records found for Employee ID "${employeeId}".`);
  }

  res.json({
    success: true,
    employee,
    periods: monthlySummaries.map((m) => m.period).sort(comparePeriods),
    monthlyHistory: monthlySummaries,
    violations: records,
  });
});

/**
 * PATCH /api/employees/:employeeId
 * Correct employee metadata (Admin/HR/Safety) and audit log the correction.
 */
const correctEmployee = asyncHandler(async (req, res) => {
  const employeeId = String(req.params.employeeId || '').trim().toUpperCase();
  const { name, department, vehicleNumber, notes } = req.body;

  const employee = await Employee.findOne({ employeeId });
  if (!employee) {
    throw ApiError.notFound(`Employee "${employeeId}" not found.`);
  }

  const before = {
    name: employee.name,
    department: employee.department,
    vehicleNumber: employee.vehicleNumber,
    notes: employee.notes,
  };

  if (name !== undefined) employee.name = String(name).trim();
  if (department !== undefined) employee.department = String(department).trim();
  if (vehicleNumber !== undefined) {
    const veh = String(vehicleNumber).trim().toUpperCase();
    employee.vehicleNumber = veh;
    if (veh && !employee.vehicleNumbers.includes(veh)) employee.vehicleNumbers.push(veh);
  }
  if (notes !== undefined) employee.notes = String(notes).trim();
  await employee.save();

  // Propagate corrected metadata to MonthlySummary records
  const summaryUpdate = {};
  if (name !== undefined) summaryUpdate.name = employee.name;
  if (department !== undefined) summaryUpdate.department = employee.department;
  if (vehicleNumber !== undefined) summaryUpdate.vehicle = employee.vehicleNumber;
  if (Object.keys(summaryUpdate).length) {
    await MonthlySummary.updateMany({ employeeId }, { $set: summaryUpdate });
  }

  await recordAudit({
    action: 'EMPLOYEE_CORRECTED',
    entityType: 'Employee',
    entityId: employee._id,
    actor: getActor(req),
    summary: `Corrected employee details for ${employeeId}.`,
    details: { before, after: { name: employee.name, department: employee.department, vehicleNumber: employee.vehicleNumber, notes: employee.notes } },
    req,
  });

  res.json({ success: true, employee });
});

/**
 * PATCH /api/employees/records/:recordId/assign-id
 * Fix a missing Employee ID on a stored violation record and recalculate Master history.
 */
const assignMissingEmployeeId = asyncHandler(async (req, res) => {
  const { recordId } = req.params;
  const newEmpId = String(req.body.employeeId || '').trim().toUpperCase();
  if (!newEmpId) throw ApiError.badRequest('A valid employeeId is required.');

  const record = await ViolationRecord.findById(recordId);
  if (!record) throw ApiError.notFound('Violation record not found.');

  const oldKey = record.employeeKey;
  const oldId = record.employeeId;
  record.employeeId = newEmpId;
  record.employeeKey = `EMP:${newEmpId}`;
  record.dataIssues = (record.dataIssues || []).filter((i) => !i.includes('Missing Employee ID'));
  await record.save();

  // Rebuild summary rows for affected period
  if (isValidPeriod(record.period)) {
    const remainingOld = await ViolationRecord.find({ period: record.period, employeeKey: oldKey, isDuplicate: false }).lean();
    if (!remainingOld.length) {
      await MonthlySummary.deleteOne({ period: record.period, employeeKey: oldKey });
    }
    const newGroup = await ViolationRecord.find({ period: record.period, employeeKey: record.employeeKey, isDuplicate: false }).lean();
    const totalViol = newGroup.reduce((s, r) => s + (r.violationCount || 0), 0);
    await MonthlySummary.findOneAndUpdate(
      { period: record.period, employeeKey: record.employeeKey },
      {
        $set: {
          employeeId: newEmpId,
          name: record.employeeName,
          department: record.department,
          vehicle: record.vehicleNumber,
          violations: totalViol,
          recordCount: newGroup.length,
          uploadId: record.uploadId,
        },
      },
      { upsert: true }
    );
  }

  await recalculateAllHistoricalSummaries();

  await recordAudit({
    action: 'EMPLOYEE_CORRECTED',
    entityType: 'ViolationRecord',
    entityId: record._id,
    period: record.period,
    actor: getActor(req),
    summary: `Assigned Employee ID ${newEmpId} (was ${oldId || 'missing'}) to violation record in ${record.period}.`,
    details: { oldId, newEmpId, oldKey, newKey: record.employeeKey },
    req,
  });

  res.json({ success: true, record });
});

module.exports = {
  listEmployees,
  getEmployeeHistory,
  correctEmployee,
  assignMissingEmployeeId,
};
