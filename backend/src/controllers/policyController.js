const MonthlySummary = require('../models/MonthlySummary');
const ApiError = require('../utils/ApiError');
const asyncHandler = require('../utils/asyncHandler');
const { isValidPeriod, comparePeriods } = require('../utils/period');
const { POLICY_STATUS, HR_APPROVAL_DISCLAIMER } = require('../config/policy');
const { computeAnalytics } = require('../services/analysisService');

/**
 * GET /api/policy/findings?period=YYYY-MM&status=...&department=...&search=...
 */
const getPolicyFindings = asyncHandler(async (req, res) => {
  const { period, status, department, search = '', sortBy = 'violations', sortOrder = 'desc' } = req.query;

  const filter = {};
  if (period) {
    if (!isValidPeriod(period)) throw ApiError.badRequest('Invalid period format. Use YYYY-MM.');
    filter.period = period;
  } else {
    const periods = await MonthlySummary.distinct('period');
    if (periods.length) filter.period = periods.sort(comparePeriods).at(-1);
  }
  if (status) {
    filter.statuses = status;
  }
  if (department) {
    filter.department = department;
  }
  if (search.trim()) {
    const regex = new RegExp(search.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    filter.$or = [{ name: regex }, { employeeId: regex }, { vehicle: regex }];
  }

  const allowedSort = new Set(['violations', 'quarterly', 'consecutiveMonths', 'highestSpeed', 'name', 'department', 'employeeId']);
  const sortField = allowedSort.has(sortBy) ? sortBy : 'violations';
  const dir = sortOrder === 'asc' ? 1 : -1;

  const rows = await MonthlySummary.find(filter).sort({ [sortField]: dir }).lean();

  const analytics = computeAnalytics(
    rows.map((r) => ({ ...r, key: r.employeeKey, id: r.employeeId })),
    [],
    {}
  );

  res.json({
    success: true,
    period: filter.period || null,
    summary: analytics.summary,
    disclaimer: HR_APPROVAL_DISCLAIMER,
    counts: {
      total: rows.length,
      counselling: rows.filter((r) => r.statuses?.includes(POLICY_STATUS.COUNSELLING)).length,
      warning: rows.filter((r) => r.statuses?.includes(POLICY_STATUS.WARNING)).length,
      third: rows.filter((r) => r.statuses?.includes(POLICY_STATUS.THIRD)).length,
      quarterly: rows.filter((r) => r.statuses?.includes(POLICY_STATUS.QUARTERLY)).length,
      missing: rows.filter((r) => r.statuses?.includes(POLICY_STATUS.MISSING)).length,
      clear: rows.filter((r) => r.statuses?.includes(POLICY_STATUS.CLEAR)).length,
    },
    findings: rows,
  });
});

/**
 * GET /api/departments?period=YYYY-MM
 */
const getDepartmentAnalysis = asyncHandler(async (req, res) => {
  const { period } = req.query;
  const filter = {};
  if (period) {
    if (!isValidPeriod(period)) throw ApiError.badRequest('Invalid period format. Use YYYY-MM.');
    filter.period = period;
  } else {
    const periods = await MonthlySummary.distinct('period');
    if (periods.length) filter.period = periods.sort(comparePeriods).at(-1);
  }

  const rows = await MonthlySummary.find(filter).lean();
  const analytics = computeAnalytics(
    rows.map((r) => ({ ...r, key: r.employeeKey, id: r.employeeId })),
    [],
    {}
  );

  res.json({
    success: true,
    period: filter.period || null,
    departments: analytics.departments,
    highestRecordedSpeed: analytics.highestRecordedSpeed,
    repeatOffenders: analytics.repeatOffenders,
  });
});

module.exports = { getPolicyFindings, getDepartmentAnalysis };
