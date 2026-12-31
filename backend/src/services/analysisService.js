const Employee = require('../models/Employee');
const ViolationRecord = require('../models/ViolationRecord');
const MonthlySummary = require('../models/MonthlySummary');
const UploadHistory = require('../models/UploadHistory');
const UploadFile = require('../models/UploadFile');
const AnalysisReport = require('../models/AnalysisReport');
const HrApproval = require('../models/HrApproval');
const env = require('../config/env');
const { POLICY_STATUS, HR_APPROVAL_DISCLAIMER } = require('../config/policy');
const ApiError = require('../utils/ApiError');
const { sha256Buffer } = require('../utils/crypto');
const { comparePeriods, periodLabel } = require('../utils/period');
const { parseExcelWorkbook } = require('./excelParserService');
const { evaluateEmployeePolicy } = require('./policyEngineService');
const { recordAudit } = require('./auditService');

/**
 * Extract full timestamped violation event details from a parsed or DB ViolationRecord row.
 */
function buildViolationEvent(row) {
  const orig = row.originalRow || {};
  const pickMeta = (keys) => {
    for (const [k, v] of Object.entries(orig)) {
      const nk = String(k).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
      if (keys.some((t) => nk === t || nk.includes(t)) && v !== '' && v !== null && v !== undefined) {
        const s = String(v).trim();
        if (s && s.toLowerCase() !== '(blank)' && s.toLowerCase() !== '(empty)') return s;
      }
    }
    return '';
  };

  let date = row.violationDate || '';
  let time = row.violationTime || '';
  // If date contains an embedded ISO timestamp (e.g. "2026-09-30T18:18:57"), split cleanly
  if (typeof date === 'string' && date.includes('T')) {
    const match = date.match(/^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2}(?::\d{2})?)/);
    if (match) {
      date = match[1];
      if (!time) time = match[2];
    }
  }
  if (!time) {
    const rawDt = pickMeta(['incident datetime', 'datetime', 'timestamp']);
    const match = rawDt.match(/T?(\d{2}:\d{2}(?::\d{2})?)$/);
    if (match) time = match[1];
  }

  return {
    date,
    time,
    vehicleNumber: row.vehicleNumber || '',
    recordedSpeed: row.recordedSpeed ?? null,
    speedLimit: row.speedLimit ?? null,
    violationCount: Number(row.violationCount) || 1,
    location: pickMeta(['location name', 'location', 'site', 'gate', 'camera', 'road']),
    campus: pickMeta(['campus name', 'campus', 'plant', 'branch']),
    eventType: pickMeta(['event type', 'violation type', 'offence type', 'offense type']),
    contact: pickMeta(['owner contact', 'contact']),
    email: pickMeta(['owner email', 'email']),
    sourceRowNumber: row.sourceRowNumber ?? null,
  };
}

function sortEventsNewestFirst(events = []) {
  return [...events].sort((a, b) => {
    const ka = `${a.date || ''}T${a.time || '00:00:00'}`;
    const kb = `${b.date || ''}T${b.time || '00:00:00'}`;
    return kb.localeCompare(ka);
  });
}

/**
 * Aggregate non-duplicate parsed rows into per-period, per-employee buckets.
 */
function aggregateRowsByPeriodAndEmployee(parsedRecords) {
  const byPeriod = new Map(); // period -> Map<employeeKey, aggregated>

  for (const row of parsedRecords) {
    if (!byPeriod.has(row.period)) byPeriod.set(row.period, new Map());
    const empMap = byPeriod.get(row.period);

    if (!empMap.has(row.employeeKey)) {
      empMap.set(row.employeeKey, {
        key: row.employeeKey,
        id: row.employeeId,
        name: row.employeeName,
        department: row.department,
        vehicle: row.vehicleNumber,
        vehicles: new Set(row.vehicleNumber ? [row.vehicleNumber] : []),
        violations: 0,
        highestSpeed: null,
        speedLimit: null,
        speeds: [],
        recordCount: 0,
        duplicateCount: 0,
        dataIssues: new Set(),
        events: [],
        sourceRows: [],
      });
    }

    const agg = empMap.get(row.employeeKey);
    if (row.vehicleNumber) {
      agg.vehicles.add(row.vehicleNumber);
      if (!agg.vehicle) agg.vehicle = row.vehicleNumber;
    }
    if (agg.name === 'Unknown Employee' && row.employeeName && row.employeeName !== 'Unknown Employee') {
      agg.name = row.employeeName;
    }
    if (agg.department === 'Unassigned' && row.department && row.department !== 'Unassigned') {
      agg.department = row.department;
    }

    for (const issue of row.dataIssues || []) {
      agg.dataIssues.add(issue);
    }

    if (row.isDuplicate) {
      agg.duplicateCount += 1;
      // Do NOT double-count duplicate violation records!
      agg.sourceRows.push({
        sourceRowNumber: row.sourceRowNumber,
        originalRow: row.originalRow,
        isDuplicate: true,
        duplicateOfRow: row.duplicateOfRow,
        dataIssues: row.dataIssues,
        violationCount: row.violationCount,
        recordedSpeed: row.recordedSpeed,
        speedLimit: row.speedLimit,
      });
      continue;
    }

    agg.violations += Number(row.violationCount) || 0;
    agg.recordCount += 1;
    agg.events.push(buildViolationEvent(row));

    if (row.recordedSpeed !== null && row.recordedSpeed !== undefined) {
      agg.speeds.push(row.recordedSpeed);
      if (agg.highestSpeed === null || row.recordedSpeed > agg.highestSpeed) {
        agg.highestSpeed = row.recordedSpeed;
        agg.speedLimit = row.speedLimit ?? agg.speedLimit;
      }
    } else if (agg.speedLimit === null && row.speedLimit !== null) {
      agg.speedLimit = row.speedLimit;
    }

    agg.sourceRows.push({
      sourceRowNumber: row.sourceRowNumber,
      originalRow: row.originalRow,
      isDuplicate: false,
      duplicateOfRow: null,
      dataIssues: row.dataIssues,
      violationCount: row.violationCount,
      recordedSpeed: row.recordedSpeed,
      speedLimit: row.speedLimit,
    });
  }

  return byPeriod;
}

/**
 * Compute summary KPIs, department breakdown, repeat offenders, and highest recorded speed.
 * Always deduplicates employee rows by key (id || key) so values are never double-counted.
 */
function computeAnalytics(employeeRows = [], allRecords = [], dataQuality = {}) {
  const uniqueMap = new Map();
  for (const row of employeeRows) {
    const dedupeId = row.key || row.id;
    if (!dedupeId) continue;
    if (!uniqueMap.has(dedupeId)) {
      uniqueMap.set(dedupeId, row);
    } else {
      const existing = uniqueMap.get(dedupeId);
      if ((Number(row.violations) || 0) > (Number(existing.violations) || 0)) {
        uniqueMap.set(dedupeId, row);
      }
    }
  }
  const dedupedRows = [...uniqueMap.values()];

  const uniqueEmployees = new Set(dedupedRows.map((e) => e.id || e.key)).size;
  const totalViolations = dedupedRows.reduce((sum, e) => sum + (Number(e.violations) || 0), 0);
  const counsellingCases = dedupedRows.filter((e) => e.statuses.includes(POLICY_STATUS.COUNSELLING)).length;
  const warningCases = dedupedRows.filter((e) => e.statuses.includes(POLICY_STATUS.WARNING)).length;
  const thirdMonthCases = dedupedRows.filter((e) => e.statuses.includes(POLICY_STATUS.THIRD)).length;
  const quarterlyCases = dedupedRows.filter((e) => e.statuses.includes(POLICY_STATUS.QUARTERLY)).length;
  const missingCases = dedupedRows.filter((e) => e.statuses.includes(POLICY_STATUS.MISSING)).length;
  const clearCases = dedupedRows.filter((e) => e.statuses.includes(POLICY_STATUS.CLEAR)).length;

  // Department-wise analysis
  const deptMap = new Map();
  for (const emp of dedupedRows) {
    const dept = emp.department || 'Unassigned';
    if (!deptMap.has(dept)) {
      deptMap.set(dept, {
        department: dept,
        employees: 0,
        totalViolations: 0,
        counsellingCases: 0,
        warningCases: 0,
        thirdMonthCases: 0,
        quarterlyCases: 0,
        missingCases: 0,
        highestSpeed: null,
        avgViolationsPerEmployee: 0,
      });
    }
    const d = deptMap.get(dept);
    d.employees += 1;
    d.totalViolations += emp.violations;
    if (emp.statuses.includes(POLICY_STATUS.COUNSELLING)) d.counsellingCases += 1;
    if (emp.statuses.includes(POLICY_STATUS.WARNING)) d.warningCases += 1;
    if (emp.statuses.includes(POLICY_STATUS.THIRD)) d.thirdMonthCases += 1;
    if (emp.statuses.includes(POLICY_STATUS.QUARTERLY)) d.quarterlyCases += 1;
    if (emp.statuses.includes(POLICY_STATUS.MISSING)) d.missingCases += 1;
    if (emp.highestSpeed !== null && emp.highestSpeed !== undefined) {
      d.highestSpeed = d.highestSpeed === null ? emp.highestSpeed : Math.max(d.highestSpeed, emp.highestSpeed);
    }
  }

  const departments = [...deptMap.values()]
    .map((d) => ({
      ...d,
      avgViolationsPerEmployee: d.employees ? Number((d.totalViolations / d.employees).toFixed(2)) : 0,
    }))
    .sort((a, b) => b.totalViolations - a.totalViolations);

  // Repeat offenders (multiple violations in month >= 2 OR consecutiveMonths >= 2 OR active in multiple historical months)
  const repeatOffenders = dedupedRows
    .filter((e) => {
      const monthsWithViolations = (e.history || []).filter((h) => h.violations > 0).length;
      return e.consecutiveMonths >= 2 || monthsWithViolations >= 2 || e.violations >= 3;
    })
    .map((e) => ({
      key: e.key,
      id: e.id,
      name: e.name,
      department: e.department,
      vehicle: e.vehicle,
      violations: e.violations,
      quarterly: e.quarterly,
      consecutiveMonths: e.consecutiveMonths || 0,
      monthsWithViolations: (e.history || []).filter((h) => h.violations > 0).length,
      statuses: e.statuses,
      action: e.action,
      highestSpeed: e.highestSpeed ?? null,
    }))
    .sort((a, b) => {
      if (b.consecutiveMonths !== a.consecutiveMonths) return b.consecutiveMonths - a.consecutiveMonths;
      return b.violations - a.violations;
    });

  // Highest recorded speed across the period (from non-duplicate records first, fallback to employee aggregates)
  let highestRecordedSpeed = null;
  for (const r of allRecords) {
    if (r.isDuplicate || r.recordedSpeed === null || r.recordedSpeed === undefined) continue;
    if (!highestRecordedSpeed || r.recordedSpeed > highestRecordedSpeed.recordedSpeed) {
      highestRecordedSpeed = {
        employeeId: r.employeeId,
        employeeName: r.employeeName,
        department: r.department,
        vehicleNumber: r.vehicleNumber,
        recordedSpeed: r.recordedSpeed,
        speedLimit: r.speedLimit ?? null,
        excessSpeed: r.speedLimit ? Number((r.recordedSpeed - r.speedLimit).toFixed(1)) : null,
        violationDate: r.violationDate || '',
        violationTime: r.violationTime || '',
      };
    }
  }
  if (!highestRecordedSpeed) {
    for (const e of dedupedRows) {
      if (e.highestSpeed === null || e.highestSpeed === undefined) continue;
      if (!highestRecordedSpeed || e.highestSpeed > highestRecordedSpeed.recordedSpeed) {
        highestRecordedSpeed = {
          employeeId: e.id,
          employeeName: e.name,
          department: e.department,
          vehicleNumber: e.vehicle,
          recordedSpeed: e.highestSpeed,
          speedLimit: e.speedLimit ?? null,
          excessSpeed: e.speedLimit ? Number((e.highestSpeed - e.speedLimit).toFixed(1)) : null,
          violationDate: '',
          violationTime: '',
        };
      }
    }
  }

  return {
    summary: {
      totalEmployees: uniqueEmployees,
      totalViolations,
      counsellingCases,
      warningCases,
      thirdMonthCases,
      quarterlyCases,
      missingCases,
      clearCases,
      repeatOffenderCount: repeatOffenders.length,
      missingIdCount: dataQuality.missingIdCount || 0,
      duplicateRowCount: dataQuality.duplicateRowCount || 0,
      invalidRowCount: dataQuality.invalidRowCount || 0,
      emptyRowsRemoved: dataQuality.emptyRowsRemoved || 0,
      highestRecordedSpeed: highestRecordedSpeed ? highestRecordedSpeed.recordedSpeed : null,
      hrApprovalDisclaimer: HR_APPROVAL_DISCLAIMER,
    },
    departments,
    repeatOffenders,
    highestRecordedSpeed,
  };
}

/**
 * Rebuild evaluated Employee records for ALL saved periods in MongoDB (YES mode).
 * Ensures uploading an earlier month or replacing a month recalculates consecutive streaks
 * and quarterly totals accurately for every employee.
 */
async function recalculateAllHistoricalSummaries() {
  const allDocs = await MonthlySummary.find({}).sort({ period: 1, employeeKey: 1 }).lean();
  if (!allDocs.length) {
    return { records: [], trends: [], periods: [] };
  }

  // Load non-duplicate ViolationRecords to attach full event dates, times, speeds & locations
  const allViolations = await ViolationRecord.find({ isDuplicate: false })
    .select('period employeeKey violationDate violationTime vehicleNumber recordedSpeed speedLimit violationCount originalRow sourceRowNumber')
    .lean();
  const eventsByKey = new Map();
  for (const v of allViolations) {
    const k = `${v.period}|${v.employeeKey}`;
    if (!eventsByKey.has(k)) eventsByKey.set(k, []);
    eventsByKey.get(k).push(buildViolationEvent(v));
  }

  const availablePeriodsSet = new Set(allDocs.map((d) => d.period));
  const periods = [...availablePeriodsSet].sort(comparePeriods);

  // Build per-employee history map: Map<employeeId, Map<period, violations>>
  const empHistory = new Map();
  for (const doc of allDocs) {
    if (!doc.employeeId) continue;
    if (!empHistory.has(doc.employeeId)) empHistory.set(doc.employeeId, new Map());
    empHistory.get(doc.employeeId).set(doc.period, doc.violations);
  }

  const bulkOps = [];
  const recordsByPeriod = new Map(periods.map((p) => [p, []]));

  for (const doc of allDocs) {
    const historyMap = doc.employeeId ? empHistory.get(doc.employeeId) || new Map() : new Map();
    const policy = evaluateEmployeePolicy({
      employeeId: doc.employeeId,
      currentViolations: doc.violations,
      period: doc.period,
      employeeHistoryMap: historyMap,
      availablePeriodsSet,
      dataIssues: doc.dataIssues || [],
      maintainMaster: true,
    });

    bulkOps.push({
      updateOne: {
        filter: { _id: doc._id },
        update: {
          $set: {
            quarterly: policy.quarterly,
            observedQuarterly: policy.observedQuarterly,
            consecutiveMonths: policy.consecutiveMonths,
            missingHistory: policy.missingHistory,
            statuses: policy.statuses,
            action: policy.action,
            findings: policy.findings,
            policyTriggers: policy.triggers,
          },
        },
      },
    });

    recordsByPeriod.get(doc.period).push({
      key: doc.employeeKey,
      id: doc.employeeId,
      name: doc.name,
      department: doc.department,
      vehicle: doc.vehicle,
      violations: doc.violations,
      quarterly: policy.quarterly,
      observedQuarterly: policy.observedQuarterly,
      statuses: policy.statuses,
      action: policy.action,
      findings: policy.findings,
      history: policy.history,
      highestSpeed: doc.highestSpeed ?? null,
      speedLimit: doc.speedLimit ?? null,
      avgSpeed: doc.avgSpeed ?? null,
      events: sortEventsNewestFirst(eventsByKey.get(`${doc.period}|${doc.employeeKey}`) || []),
      consecutiveMonths: policy.consecutiveMonths,
      missingHistory: policy.missingHistory,
      missingPriorMonths: policy.missingPriorMonths,
      quarterKey: policy.quarterKey,
      quarterLabel: policy.quarterLabel,
      isQuarterlyComplete: policy.isQuarterlyComplete,
      policyTriggers: policy.triggers,
      dataIssues: doc.dataIssues || [],
      requiresHrApproval: policy.requiresHrApproval,
      hrApprovalDisclaimer: policy.hrApprovalDisclaimer,
    });
  }

  if (bulkOps.length) {
    await MonthlySummary.bulkWrite(bulkOps);
  }

  const records = periods.map((p) => ({
    period: p,
    employees: recordsByPeriod.get(p).sort((a, b) => b.violations - a.violations),
  }));

  const trends = records.map((r) => ({
    period: r.period,
    violations: r.employees.reduce((sum, e) => sum + e.violations, 0),
    employees: r.employees.length,
  }));

  return { records, trends, periods };
}

/**
 * Build Master Excel metadata object matching the frontend `Report['master']` type.
 */
async function buildMasterMetadata() {
  const [employeeCount, monthlyRecordCount, periods, uploads] = await Promise.all([
    Employee.countDocuments({}),
    MonthlySummary.countDocuments({}),
    MonthlySummary.distinct('period'),
    UploadHistory.find({ status: { $nin: ['Deleted', 'Superseded'] } })
      .sort({ createdAt: -1 })
      .limit(100)
      .lean(),
  ]);

  const sortedPeriods = periods.sort(comparePeriods);
  const latestUpload = uploads[0];

  return {
    status: sortedPeriods.length ? 'Up to date' : 'Empty',
    updatedAt: latestUpload ? latestUpload.createdAt.toISOString() : new Date().toISOString(),
    employees: employeeCount,
    monthlyRecords: monthlyRecordCount,
    periods: sortedPeriods,
    uploads: uploads.map((u) => ({
      id: String(u._id),
      file: u.fileName,
      period: u.period,
      uploadedAt: u.createdAt.toISOString(),
      employees: u.employeesCount,
      violations: u.totalViolations,
      status: u.status,
      format: u.format,
      duplicateRowCount: u.duplicateRowCount,
      missingIdCount: u.missingIdCount,
      invalidRowCount: u.invalidRowCount,
    })),
  };
}

/**
 * Main analysis entry point supporting BOTH modes:
 * - maintainMaster = true  (YES – Maintain Historical Records)
 * - maintainMaster = false (NO  – Current Excel Only)
 */
async function runAnalysis({
  file,
  period,
  maintainMaster = false,
  columnMapping = null,
  sheetName = null,
  format = null,
  allowReplace = false,
  includeMissing = false,
  actor,
  req,
}) {
  if (!file || !file.buffer) {
    throw ApiError.badRequest('Please attach an Excel workbook (.xlsx or .xls) to analyze.');
  }

  const fileHash = sha256Buffer(file.buffer);
  const originalName = file.originalname || 'upload.xlsx';

  // Parse and validate Excel file
  const parsed = await parseExcelWorkbook(file.buffer, originalName, {
    defaultPeriod: period,
    columnMapping,
    sheetName,
    format,
  });

  // In YES mode, check for duplicate file upload BEFORE saving anything
  if (maintainMaster) {
    const existingDuplicate = await UploadHistory.findOne({
      fileHash,
      period,
      status: { $in: ['Merged', 'Replaced'] },
    }).lean();

    if (existingDuplicate && !allowReplace) {
      await recordAudit({
        action: 'EXCEL_DUPLICATE_BLOCKED',
        entityType: 'UploadHistory',
        entityId: existingDuplicate._id,
        period,
        actor,
        summary: `Blocked duplicate upload "${originalName}" for ${periodLabel(period)} (identical to earlier upload).`,
        details: { fileHash, existingUploadId: String(existingDuplicate._id) },
        req,
      });
      throw ApiError.conflict(
        `"${originalName}" was already uploaded for ${periodLabel(period)} on ${new Date(existingDuplicate.createdAt).toLocaleDateString()}. Duplicate uploads are blocked to prevent double-counting. Click "Replace existing upload" to replace it, or choose a different month.`,
        { code: 'DUPLICATE_UPLOAD', existingUploadId: String(existingDuplicate._id), period }
      );
    }
  }

  // Aggregate parsed rows (excluding in-file duplicates from counts)
  const aggregatedByPeriod = aggregateRowsByPeriodAndEmployee(parsed.records);
  // Ensure the requested primary period always exists in the output (even if workbook had explicit dates from another month)
  if (!aggregatedByPeriod.has(period)) {
    aggregatedByPeriod.set(period, new Map());
  }

  // Attach original rows for Highlighted Excel export
  const preservedOriginalRows = parsed.records.map((r) => ({
    sourceRowNumber: r.sourceRowNumber,
    period: r.period,
    employeeKey: r.employeeKey,
    employeeId: r.employeeId,
    employeeName: r.employeeName,
    department: r.department,
    vehicleNumber: r.vehicleNumber,
    violationDate: r.violationDate,
    violationTime: r.violationTime,
    recordedSpeed: r.recordedSpeed,
    speedLimit: r.speedLimit,
    violationCount: r.violationCount,
    isDuplicate: r.isDuplicate,
    duplicateOfRow: r.duplicateOfRow,
    dataIssues: r.dataIssues,
    originalRow: r.originalRow,
  }));

  // =========================================================================
  // MODE: NO — Current Excel Only (NO historical persistence / NO Master Excel)
  // =========================================================================
  if (!maintainMaster) {
    const filePeriods = [...aggregatedByPeriod.keys()].sort(comparePeriods);
    const availablePeriodsSet = new Set(filePeriods);

    // Build history ONLY from what exists inside this single uploaded workbook!
    // Never load MongoDB history, never invent prior months, never treat missing months as zero!
    const empHistory = new Map();
    for (const [p, empMap] of aggregatedByPeriod.entries()) {
      for (const agg of empMap.values()) {
        if (!agg.id) continue;
        if (!empHistory.has(agg.id)) empHistory.set(agg.id, new Map());
        empHistory.get(agg.id).set(p, agg.violations);
      }
    }

    const records = filePeriods.map((p) => {
      const empMap = aggregatedByPeriod.get(p);
      const employees = [...empMap.values()]
        .filter((agg) => includeMissing || Boolean(agg.id))
        .map((agg) => {
        const historyMap = agg.id ? empHistory.get(agg.id) || new Map() : new Map();
        const policy = evaluateEmployeePolicy({
          employeeId: agg.id,
          currentViolations: agg.violations,
          period: p,
          employeeHistoryMap: historyMap,
          availablePeriodsSet,
          dataIssues: [...agg.dataIssues],
          maintainMaster: false,
        });
        const avgSpeed = agg.speeds.length
          ? Number((agg.speeds.reduce((a, b) => a + b, 0) / agg.speeds.length).toFixed(1))
          : null;

        return {
          key: agg.key,
          id: agg.id,
          name: agg.name,
          department: agg.department,
          vehicle: agg.vehicle,
          violations: agg.violations,
          quarterly: policy.quarterly,
          observedQuarterly: policy.observedQuarterly,
          statuses: policy.statuses,
          action: policy.action,
          findings: policy.findings,
          history: policy.history,
          highestSpeed: agg.highestSpeed,
          speedLimit: agg.speedLimit,
          avgSpeed,
          events: sortEventsNewestFirst(agg.events),
          consecutiveMonths: policy.consecutiveMonths,
          missingHistory: policy.missingHistory,
          missingPriorMonths: policy.missingPriorMonths,
          quarterKey: policy.quarterKey,
          quarterLabel: policy.quarterLabel,
          isQuarterlyComplete: policy.isQuarterlyComplete,
          policyTriggers: policy.triggers,
          dataIssues: [...agg.dataIssues],
          requiresHrApproval: policy.requiresHrApproval,
          hrApprovalDisclaimer: policy.hrApprovalDisclaimer,
        };
      }).sort((a, b) => b.violations - a.violations);

      return { period: p, employees };
    });

    const nonEmptyFilePeriods = records.filter((r) => r.employees.length > 0).map((r) => r.period);
    const effectivePeriod =
      nonEmptyFilePeriods.includes(period) || nonEmptyFilePeriods.length === 0
        ? period
        : nonEmptyFilePeriods[nonEmptyFilePeriods.length - 1];
    const targetPeriodRows = records.find((r) => r.period === effectivePeriod)?.employees || [];
    const targetRawRecords = parsed.records.filter((r) => r.period === effectivePeriod);
    const analytics = computeAnalytics(targetPeriodRows, targetRawRecords, parsed.dataQuality);

    // Store ephemeral report snapshot ONLY (auto-expires via TTL index; NO historical tables touched!)
    const expiresAt = new Date(Date.now() + env.ephemeralReportTtlHours * 60 * 60 * 1000);
    const reportDoc = await AnalysisReport.create({
      file: originalName,
      period: effectivePeriod,
      maintainMaster: false,
      mode: 'current-only',
      format: parsed.format,
      uploadId: null,
      detectedHeaders: parsed.headers,
      columnMapping: parsed.columnMapping,
      records,
      summary: analytics.summary,
      departments: analytics.departments,
      repeatOffenders: analytics.repeatOffenders,
      highestRecordedSpeed: analytics.highestRecordedSpeed,
      dataQuality: parsed.dataQuality,
      originalRows: preservedOriginalRows,
      createdBy: actor,
      expiresAt,
    });

    await recordAudit({
      action: 'ANALYSIS_RUN',
      entityType: 'AnalysisReport',
      entityId: reportDoc._id,
      period,
      actor,
      summary: `Analyzed "${originalName}" for ${periodLabel(period)} in Current Excel Only mode (no historical records saved).`,
      details: {
        mode: 'current-only',
        format: parsed.format,
        employees: analytics.summary.totalEmployees,
        violations: analytics.summary.totalViolations,
        duplicates: parsed.dataQuality.duplicateRowCount,
        missingIds: parsed.dataQuality.missingIdCount,
      },
      req,
    });

    return formatReportResponse(reportDoc);
  }

  // =========================================================================
  // MODE: YES — Maintain Historical Records & Merge into Master Excel
  // =========================================================================
  const periodsToMerge = [...aggregatedByPeriod.keys()].filter((p) => aggregatedByPeriod.get(p).size > 0);
  if (!periodsToMerge.includes(period)) periodsToMerge.push(period);

  // If replacing an existing period upload, mark older uploads as Superseded & clear that period's rows first
  if (allowReplace) {
    const previousUploads = await UploadHistory.find({
      period: { $in: periodsToMerge },
      status: { $in: ['Merged', 'Replaced'] },
    }).lean();

    if (previousUploads.length) {
      await UploadHistory.updateMany(
        { _id: { $in: previousUploads.map((u) => u._id) } },
        { $set: { status: 'Superseded' } }
      );
      await ViolationRecord.deleteMany({ period: { $in: periodsToMerge } });
      await MonthlySummary.deleteMany({ period: { $in: periodsToMerge } });
    }
  }

  const totalViolationsInUpload = parsed.records
    .filter((r) => !r.isDuplicate)
    .reduce((sum, r) => sum + (Number(r.violationCount) || 0), 0);
  const uniqueEmployeesInUpload = new Set(
    parsed.records.map((r) => r.employeeId || r.employeeKey)
  ).size;

  // Create UploadHistory record
  const uploadDoc = await UploadHistory.create({
    fileName: originalName,
    fileHash,
    fileSizeBytes: file.size || file.buffer.length,
    period,
    periodsCovered: periodsToMerge.sort(comparePeriods),
    format: parsed.format,
    status: allowReplace ? 'Replaced' : 'Merged',
    employeesCount: uniqueEmployeesInUpload,
    totalViolations: totalViolationsInUpload,
    rawRowCount: parsed.dataQuality.rawRowCount,
    validRowCount: parsed.dataQuality.validRowCount,
    emptyRowsRemoved: parsed.dataQuality.emptyRowsRemoved,
    missingIdCount: parsed.dataQuality.missingIdCount,
    invalidRowCount: parsed.dataQuality.invalidRowCount,
    duplicateRowCount: parsed.dataQuality.duplicateRowCount,
    columnMapping: parsed.columnMapping,
    detectedHeaders: parsed.headers,
    uploadedBy: actor,
  });

  // Store original uploaded file bytes separately so users can download their exact saved file later
  await UploadFile.findOneAndUpdate(
    { uploadId: uploadDoc._id },
    {
      $set: {
        fileName: originalName,
        mimeType:
          file.mimetype ||
          (originalName.toLowerCase().endsWith('.xls')
            ? 'application/vnd.ms-excel'
            : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'),
        sizeBytes: file.size || file.buffer.length,
        buffer: file.buffer,
      },
    },
    { upsert: true }
  );

  // Save raw violation records (skipping duplicate rows that already exist for same period if merging)
  const existingDedupeKeys = new Set();
  const existingVehiclePeriodKeys = new Set();
  if (!allowReplace) {
    const existingKeys = await ViolationRecord.find(
      { period: { $in: periodsToMerge }, isDuplicate: false },
      { dedupeKey: 1, period: 1, employeeKey: 1, vehicleNumber: 1 }
    ).lean();
    for (const k of existingKeys) {
      existingDedupeKeys.add(k.dedupeKey);
      if (parsed.format === 'monthly-summary' && k.vehicleNumber) {
        existingVehiclePeriodKeys.add(`${k.period}|${k.vehicleNumber.toUpperCase()}`);
      }
    }
  }

  const newViolationDocs = [];
  const crossUploadDuplicates = [];
  for (const r of parsed.records) {
    const vehPeriodKey = r.vehicleNumber ? `${r.period}|${r.vehicleNumber.toUpperCase()}` : '';
    const alreadyInDb =
      !allowReplace &&
      !r.isDuplicate &&
      (existingDedupeKeys.has(r.dedupeKey) ||
        (parsed.format === 'monthly-summary' && vehPeriodKey && existingVehiclePeriodKeys.has(vehPeriodKey)));
    if (alreadyInDb) {
      crossUploadDuplicates.push({
        rowNumber: r.sourceRowNumber,
        employeeId: r.employeeId,
        employeeName: r.employeeName,
        period: r.period,
        reason: 'Record already exists in historical Master Excel data for this period (prevented double-counting).',
      });
    }
    newViolationDocs.push({
      uploadId: uploadDoc._id,
      period: r.period,
      employeeKey: r.employeeKey,
      employeeId: r.employeeId,
      employeeName: r.employeeName,
      department: r.department,
      vehicleNumber: r.vehicleNumber,
      violationDate: r.violationDate,
      violationTime: r.violationTime,
      recordedSpeed: r.recordedSpeed,
      speedLimit: r.speedLimit,
      violationCount: r.violationCount,
      sourceRowNumber: r.sourceRowNumber,
      originalRow: r.originalRow,
      isDuplicate: r.isDuplicate || alreadyInDb,
      duplicateOfRow: r.duplicateOfRow,
      dataIssues: alreadyInDb
        ? [...r.dataIssues, 'Duplicate of previously uploaded record in Master Excel']
        : r.dataIssues,
      dedupeKey: r.dedupeKey,
    });
  }

  if (newViolationDocs.length) {
    await ViolationRecord.insertMany(newViolationDocs);
  }

  // Merge non-duplicate records into MonthlySummary & Employee master collections
  // (Automatically skip missing Employee ID / Vehicle Owner rows unless includeMissing=true;
  // they remain logged in ViolationRecord & dataQuality.missingIds for audit/review.)
  for (const [p, empMap] of aggregatedByPeriod.entries()) {
    for (const agg of empMap.values()) {
      if (!includeMissing && !agg.id) continue;
      // Rebuild per-period totals cleanly from persisted non-duplicate ViolationRecords for exact idempotency
      const dbRecords = await ViolationRecord.find({
        period: p,
        employeeKey: agg.key,
        isDuplicate: false,
      }).lean();

      if (!dbRecords.length && agg.duplicateCount === 0) continue;

      const totalViol = dbRecords.reduce((s, x) => s + (Number(x.violationCount) || 0), 0);
      const speeds = dbRecords.map((x) => x.recordedSpeed).filter((v) => v !== null && v !== undefined);
      const highestSpeed = speeds.length ? Math.max(...speeds) : null;
      const avgSpeed = speeds.length ? Number((speeds.reduce((a, b) => a + b, 0) / speeds.length).toFixed(1)) : null;
      const topSpeedRec = highestSpeed !== null ? dbRecords.find((x) => x.recordedSpeed === highestSpeed) : null;
      const speedLimit = topSpeedRec?.speedLimit ?? dbRecords.find((x) => x.speedLimit !== null)?.speedLimit ?? null;

      await MonthlySummary.findOneAndUpdate(
        { period: p, employeeKey: agg.key },
        {
          $set: {
            employeeId: agg.id,
            name: agg.name,
            department: agg.department,
            vehicle: agg.vehicle,
            violations: totalViol,
            highestSpeed,
            speedLimit,
            avgSpeed,
            dataIssues: [...agg.dataIssues],
            recordCount: dbRecords.length,
            uploadId: uploadDoc._id,
            sourceRows: agg.sourceRows.slice(0, 50),
          },
        },
        { upsert: true, new: true }
      );

      // Upsert master Employee record matched by Employee ID
      if (agg.id) {
        const allEmpSummaries = await MonthlySummary.find({ employeeId: agg.id }).lean();
        const empPeriods = allEmpSummaries.map((s) => s.period).sort(comparePeriods);
        const totalHistorical = allEmpSummaries.reduce((s, x) => s + (Number(x.violations) || 0), 0);
        const empHighest = allEmpSummaries.reduce(
          (max, x) => (x.highestSpeed !== null && (max === null || x.highestSpeed > max) ? x.highestSpeed : max),
          null
        );

        await Employee.findOneAndUpdate(
          { employeeId: agg.id },
          {
            $set: {
              name: agg.name !== 'Unknown Employee' ? agg.name : undefined,
              department: agg.department !== 'Unassigned' ? agg.department : undefined,
              vehicleNumber: agg.vehicle || undefined,
              firstSeenPeriod: empPeriods[0] || p,
              lastSeenPeriod: empPeriods[empPeriods.length - 1] || p,
              totalHistoricalViolations: totalHistorical,
              highestRecordedSpeed: empHighest,
            },
            $addToSet: agg.vehicles.size ? { vehicleNumbers: { $each: [...agg.vehicles] } } : {},
          },
          { upsert: true, new: true }
        );
      }
    }
  }

  // Recalculate ALL periods so consecutive-month and quarterly triggers stay 100% consistent
  const recalculated = await recalculateAllHistoricalSummaries();
  const masterMeta = await buildMasterMetadata();

  // If all parsed rows came from explicit dates (e.g. Sept 2026) while dropdown was left on another month,
  // use the actual data period so summary KPIs, PDF, Excel, AI, and frontend all match real data!
  const effectivePeriod =
    recalculated.periods.includes(period) || recalculated.periods.length === 0
      ? period
      : recalculated.periods[recalculated.periods.length - 1];

  // Update uploadDoc period if actual dated rows live in a different single month
  const nonEmptyUploadPeriods = parsed.periodsCovered.filter((p) => (aggregatedByPeriod.get(p)?.size || 0) > 0);
  if (nonEmptyUploadPeriods.length === 1 && uploadDoc.period !== nonEmptyUploadPeriods[0]) {
    uploadDoc.period = nonEmptyUploadPeriods[0];
    uploadDoc.periodsCovered = [nonEmptyUploadPeriods[0]];
    await uploadDoc.save();
  }

  // Compute analytics for effective target period
  const targetPeriodRows = recalculated.records.find((r) => r.period === effectivePeriod)?.employees || [];
  const targetDbRecords = await ViolationRecord.find({ period: effectivePeriod }).lean();

  const mergedDataQuality = {
    ...parsed.dataQuality,
    duplicateRecords: [...parsed.dataQuality.duplicateRecords, ...crossUploadDuplicates],
    duplicateRowCount: parsed.dataQuality.duplicateRowCount + crossUploadDuplicates.length,
    crossUploadDuplicates,
  };

  const analytics = computeAnalytics(targetPeriodRows, targetDbRecords, mergedDataQuality);

  // Create AnalysisReport persisted permanently (expiresAt = null)
  const reportDoc = await AnalysisReport.create({
    file: originalName,
    period: effectivePeriod,
    maintainMaster: true,
    mode: 'historical',
    format: parsed.format,
    uploadId: uploadDoc._id,
    detectedHeaders: parsed.headers,
    columnMapping: parsed.columnMapping,
    records: recalculated.records,
    trends: recalculated.trends,
    master: await buildMasterMetadata(),
    summary: analytics.summary,
    departments: analytics.departments,
    repeatOffenders: analytics.repeatOffenders,
    highestRecordedSpeed: analytics.highestRecordedSpeed,
    dataQuality: mergedDataQuality,
    originalRows: preservedOriginalRows,
    createdBy: actor,
    expiresAt: null,
  });

  uploadDoc.reportId = reportDoc._id;
  await uploadDoc.save();

  // Queue HR approval items for all actionable policy triggers in the effective target period
  const hrOps = targetPeriodRows
    .filter((emp) => emp.requiresHrApproval)
    .map((emp) => ({
      updateOne: {
        filter: { period: effectivePeriod, employeeKey: emp.key },
        update: {
          $setOnInsert: {
            approvalStatus: 'Pending',
            approvedAction: '',
            comments: '',
          },
          $set: {
            reportId: reportDoc._id,
            employeeId: emp.id,
            employeeName: emp.name,
            department: emp.department,
            violations: emp.violations,
            quarterly: emp.quarterly,
            statuses: emp.statuses,
            recommendedAction: emp.action,
            policyTriggers: emp.policyTriggers || [],
          },
        },
        upsert: true,
      },
    }));

  if (hrOps.length) {
    await HrApproval.bulkWrite(hrOps);
  }

  await recordAudit({
    action: allowReplace ? 'EXCEL_REPLACED' : 'EXCEL_UPLOAD',
    entityType: 'UploadHistory',
    entityId: uploadDoc._id,
    period,
    actor,
    summary: `${allowReplace ? 'Replaced' : 'Merged'} "${originalName}" for ${periodLabel(period)} into Master Excel (${analytics.summary.totalEmployees} employees, ${analytics.summary.totalViolations} violations).`,
    details: {
      uploadId: String(uploadDoc._id),
      reportId: String(reportDoc._id),
      format: parsed.format,
      fileHash,
      duplicates: mergedDataQuality.duplicateRowCount,
      missingIds: mergedDataQuality.missingIdCount,
      invalidRows: mergedDataQuality.invalidRowCount,
      hrActionsQueued: hrOps.length,
    },
    req,
  });

  return formatReportResponse(reportDoc);
}

/**
 * Format an AnalysisReport document into the exact contract expected by the existing frontend,
 * plus rich analytics properties.
 */
function formatReportResponse(reportDoc) {
  const doc = reportDoc.toObject ? reportDoc.toObject() : reportDoc;
  const response = {
    id: String(doc._id),
    file: doc.file,
    period: doc.period,
    records: doc.records || [],
    maintainMaster: Boolean(doc.maintainMaster),
    mode: doc.mode,
    format: doc.format,
    uploadId: doc.uploadId ? String(doc.uploadId) : null,
    detectedHeaders: doc.detectedHeaders || [],
    columnMapping: doc.columnMapping || {},
    summary: doc.summary || {},
    departments: doc.departments || [],
    repeatOffenders: doc.repeatOffenders || [],
    highestRecordedSpeed: doc.highestRecordedSpeed || null,
    dataQuality: doc.dataQuality || {},
    createdAt: doc.createdAt ? new Date(doc.createdAt).toISOString() : new Date().toISOString(),
  };

  if (doc.maintainMaster) {
    response.trends = doc.trends || [];
    response.master = doc.master;
  }

  return response;
}

/**
 * Analyze multiple Excel files together in a single batch.
 * - YES mode (maintainMaster = true): merges each file into MongoDB history in order
 *   (each keeping its own UploadHistory & downloadable UploadFile) and returns the combined report.
 * - NO mode (maintainMaster = false): parses and merges all files in memory ONLY
 *   (zero historical DB writes), calculates cross-file consecutive & quarterly rules,
 *   and saves a single ephemeral report snapshot for AI/Excel/PDF exports.
 */
async function runBatchAnalysis({
  files = [],
  periods = [],
  defaultPeriod,
  maintainMaster = false,
  allowReplace = false,
  includeMissing = false,
  actor,
  req,
}) {
  if (!Array.isArray(files) || files.length === 0) {
    throw ApiError.badRequest('Please attach at least one Excel workbook (.xlsx or .xls).');
  }
  if (files.length === 1) {
    return runAnalysis({
      file: files[0],
      period: periods[0] || defaultPeriod,
      maintainMaster,
      allowReplace,
      includeMissing,
      actor,
      req,
    });
  }

  // YES mode: merge each workbook sequentially so each keeps its own UploadHistory & Replace/Download control
  if (maintainMaster) {
    let lastReport = null;
    for (let i = 0; i < files.length; i += 1) {
      const assignedPeriod = periods[i] || defaultPeriod;
      lastReport = await runAnalysis({
        file: files[i],
        period: assignedPeriod,
        maintainMaster: true,
        allowReplace,
        includeMissing,
        actor,
        req,
      });
    }
    return lastReport;
  }

  // NO mode: parse all workbooks in memory (NO historical writes!)
  const allParsedRecords = [];
  const combinedHeaders = new Set();
  const combinedMissing = [];
  const combinedInvalid = [];
  const combinedDuplicates = [];
  let totalRaw = 0;
  let totalEmpty = 0;
  let totalSummarySkipped = 0;
  let detectedFormat = 'transaction';

  for (let i = 0; i < files.length; i += 1) {
    const file = files[i];
    const targetPeriod = periods[i] || defaultPeriod;
    const parsed = await parseExcelWorkbook(file.buffer, file.originalname || `file-${i + 1}.xlsx`, {
      defaultPeriod: targetPeriod,
    });
    if (parsed.format === 'monthly-summary') detectedFormat = 'monthly-summary';
    parsed.headers.forEach((h) => combinedHeaders.add(h));
    totalRaw += parsed.dataQuality.rawRowCount || 0;
    totalEmpty += parsed.dataQuality.emptyRowsRemoved || 0;
    totalSummarySkipped += parsed.dataQuality.summaryRowsSkipped || 0;
    combinedMissing.push(...(parsed.dataQuality.missingIds || []));
    combinedInvalid.push(...(parsed.dataQuality.invalidRows || []));
    combinedDuplicates.push(...(parsed.dataQuality.duplicateRecords || []));
    allParsedRecords.push(...parsed.records);
  }

  const aggregatedByPeriod = aggregateRowsByPeriodAndEmployee(allParsedRecords);
  const filePeriods = [...aggregatedByPeriod.keys()].sort(comparePeriods);
  const availablePeriodsSet = new Set(filePeriods);

  const empHistory = new Map();
  for (const [p, empMap] of aggregatedByPeriod.entries()) {
    for (const agg of empMap.values()) {
      if (!agg.id) continue;
      if (!empHistory.has(agg.id)) empHistory.set(agg.id, new Map());
      empHistory.get(agg.id).set(p, agg.violations);
    }
  }

  const records = filePeriods.map((p) => {
    const empMap = aggregatedByPeriod.get(p);
    const employees = [...empMap.values()]
      .filter((agg) => includeMissing || Boolean(agg.id))
      .map((agg) => {
        const historyMap = agg.id ? empHistory.get(agg.id) || new Map() : new Map();
        const policy = evaluateEmployeePolicy({
          employeeId: agg.id,
          currentViolations: agg.violations,
          period: p,
          employeeHistoryMap: historyMap,
          availablePeriodsSet,
          dataIssues: [...agg.dataIssues],
          maintainMaster: false,
        });
        const avgSpeed = agg.speeds.length
          ? Number((agg.speeds.reduce((a, b) => a + b, 0) / agg.speeds.length).toFixed(1))
          : null;
        return {
          key: agg.key,
          id: agg.id,
          name: agg.name,
          department: agg.department,
          vehicle: agg.vehicle,
          violations: agg.violations,
          quarterly: policy.quarterly,
          observedQuarterly: policy.observedQuarterly,
          statuses: policy.statuses,
          action: policy.action,
          findings: policy.findings,
          history: policy.history,
          highestSpeed: agg.highestSpeed,
          speedLimit: agg.speedLimit,
          avgSpeed,
          events: sortEventsNewestFirst(agg.events),
          consecutiveMonths: policy.consecutiveMonths,
          missingHistory: policy.missingHistory,
          missingPriorMonths: policy.missingPriorMonths,
          quarterKey: policy.quarterKey,
          quarterLabel: policy.quarterLabel,
          isQuarterlyComplete: policy.isQuarterlyComplete,
          policyTriggers: policy.triggers,
          dataIssues: [...agg.dataIssues],
          requiresHrApproval: policy.requiresHrApproval,
          hrApprovalDisclaimer: policy.hrApprovalDisclaimer,
        };
      })
      .sort((a, b) => b.violations - a.violations);
    return { period: p, employees };
  });

  const nonEmptyPeriods = records.filter((r) => r.employees.length > 0).map((r) => r.period);
  const effectivePeriod = nonEmptyPeriods[nonEmptyPeriods.length - 1] || defaultPeriod;
  const targetRows = records.find((r) => r.period === effectivePeriod)?.employees || [];
  const targetRaw = allParsedRecords.filter((r) => r.period === effectivePeriod);

  const dataQuality = {
    rawRowCount: totalRaw,
    validRowCount: allParsedRecords.filter((r) => !r.isDuplicate).length,
    emptyRowsRemoved: totalEmpty,
    summaryRowsSkipped: totalSummarySkipped,
    missingIds: combinedMissing,
    missingIdCount: combinedMissing.length,
    invalidRows: combinedInvalid,
    invalidRowCount: combinedInvalid.length,
    duplicateRecords: combinedDuplicates,
    duplicateRowCount: combinedDuplicates.length,
  };

  const analytics = computeAnalytics(targetRows, targetRaw, dataQuality);
  const labelName = files.length === 1 ? files[0].originalname : `${files.length} files (${files.map((f) => f.originalname).join(', ').slice(0, 80)})`;
  const expiresAt = new Date(Date.now() + env.ephemeralReportTtlHours * 60 * 60 * 1000);

  const reportDoc = await AnalysisReport.create({
    file: labelName,
    period: effectivePeriod,
    maintainMaster: false,
    mode: 'current-only',
    format: detectedFormat,
    uploadId: null,
    detectedHeaders: [...combinedHeaders],
    columnMapping: {},
    records,
    summary: analytics.summary,
    departments: analytics.departments,
    repeatOffenders: analytics.repeatOffenders,
    highestRecordedSpeed: analytics.highestRecordedSpeed,
    dataQuality,
    originalRows: allParsedRecords.map((r) => ({
      sourceRowNumber: r.sourceRowNumber,
      period: r.period,
      employeeKey: r.employeeKey,
      employeeId: r.employeeId,
      employeeName: r.employeeName,
      department: r.department,
      vehicleNumber: r.vehicleNumber,
      violationDate: r.violationDate,
      violationTime: r.violationTime,
      recordedSpeed: r.recordedSpeed,
      speedLimit: r.speedLimit,
      violationCount: r.violationCount,
      isDuplicate: r.isDuplicate,
      duplicateOfRow: r.duplicateOfRow,
      dataIssues: r.dataIssues,
      originalRow: r.originalRow,
    })),
    createdBy: actor,
    expiresAt,
  });

  await recordAudit({
    action: 'ANALYSIS_RUN',
    entityType: 'AnalysisReport',
    entityId: reportDoc._id,
    period: effectivePeriod,
    actor,
    summary: `Analyzed ${files.length} file(s) in batch (Current Excel Only mode, ${filePeriods.length} period(s)).`,
    details: { fileCount: files.length, periods: filePeriods, mode: 'current-only' },
    req,
  });

  return formatReportResponse(reportDoc);
}

module.exports = {
  runAnalysis,
  runBatchAnalysis,
  computeAnalytics,
  recalculateAllHistoricalSummaries,
  buildMasterMetadata,
  formatReportResponse,
};
