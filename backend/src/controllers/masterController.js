const mongoose = require('mongoose');
const ExcelJS = require('exceljs');
const UploadHistory = require('../models/UploadHistory');
const UploadFile = require('../models/UploadFile');
const ViolationRecord = require('../models/ViolationRecord');
const MonthlySummary = require('../models/MonthlySummary');
const Employee = require('../models/Employee');
const HrApproval = require('../models/HrApproval');
const AnalysisReport = require('../models/AnalysisReport');
const ApiError = require('../utils/ApiError');
const asyncHandler = require('../utils/asyncHandler');
const { getActor } = require('../middleware/auth');
const { periodLabel, comparePeriods, toPeriod } = require('../utils/period');
const {
  runAnalysis,
  buildMasterMetadata,
  recalculateAllHistoricalSummaries,
  computeAnalytics,
} = require('../services/analysisService');
const { generateMasterExcel } = require('../services/excelExportService');
const { recordAudit } = require('../services/auditService');

/**
 * GET /api/master
 * Return Master Excel status and summary metadata.
 */
const getMasterStatus = asyncHandler(async (req, res) => {
  const meta = await buildMasterMetadata();
  res.json({ success: true, master: meta });
});

/**
 * GET /api/master/report
 * Build and return the live Master Excel Report JSON from MongoDB so the frontend
 * can open past uploaded data and upload history directly without uploading a new file.
 */
const getLiveMasterReport = asyncHandler(async (req, res) => {
  const master = await buildMasterMetadata();
  if (!master.periods.length || !master.uploads.length) {
    throw ApiError.notFound('No saved historical uploads found yet. Upload an Excel file with "Yes, maintain history" selected.');
  }

  const latestUpload = master.uploads[0];
  const latestReportDoc = latestUpload.reportId
    ? await AnalysisReport.findById(latestUpload.reportId).lean()
    : await AnalysisReport.findOne({ maintainMaster: true }).sort({ createdAt: -1 }).lean();

  const recalculated = await recalculateAllHistoricalSummaries();
  const targetPeriod = recalculated.periods.includes(latestUpload.period)
    ? latestUpload.period
    : recalculated.periods[recalculated.periods.length - 1];
  const targetRows = recalculated.records.find((r) => r.period === targetPeriod)?.employees || [];
  const violRows = await ViolationRecord.find({ period: targetPeriod }).lean();

  const remainingUploads = await UploadHistory.find({ period: targetPeriod, status: { $ne: 'Deleted' } }).lean();
  const missingIdsList = violRows
    .filter((r) => !r.employeeId && !r.isDuplicate)
    .map((r) => ({
      rowNumber: r.sourceRowNumber,
      employeeName: r.employeeName,
      department: r.department,
      vehicleNumber: r.vehicleNumber,
      violationDate: r.violationDate,
      violationCount: r.violationCount,
      reason: 'Vehicle Owner / Employee ID is blank',
    }));
  const duplicateRecordsList = violRows
    .filter((r) => r.isDuplicate)
    .map((r) => ({
      rowNumber: r.sourceRowNumber,
      duplicateOfRow: r.duplicateOfRow,
      employeeId: r.employeeId,
      employeeName: r.employeeName,
      period: r.period,
      violationDate: r.violationDate,
      violationTime: r.violationTime,
      recordedSpeed: r.recordedSpeed,
      vehicleNumber: r.vehicleNumber,
      violationCount: r.violationCount,
      reason: (r.dataIssues || []).find((i) => i.includes('Duplicate')) || 'Duplicate record',
    }));
  const dataQuality = {
    rawRowCount: remainingUploads.reduce((s, u) => s + (u.rawRowCount || 0), 0),
    validRowCount: violRows.filter((r) => !r.isDuplicate).length,
    emptyRowsRemoved: remainingUploads.reduce((s, u) => s + (u.emptyRowsRemoved || 0), 0),
    missingIds: missingIdsList,
    missingIdCount: missingIdsList.length,
    duplicateRecords: duplicateRecordsList,
    duplicateRowCount: duplicateRecordsList.length,
    invalidRowCount: remainingUploads.reduce((s, u) => s + (u.invalidRowCount || 0), 0),
  };
  const analytics = computeAnalytics(targetRows, violRows, dataQuality);

  res.json({
    id: latestReportDoc ? String(latestReportDoc._id) : String(latestUpload.id),
    file: latestUpload.file,
    period: targetPeriod,
    maintainMaster: true,
    mode: 'historical',
    format: latestUpload.format,
    records: recalculated.records,
    trends: recalculated.trends,
    master,
    summary: analytics.summary,
    departments: analytics.departments,
    repeatOffenders: analytics.repeatOffenders,
    highestRecordedSpeed: analytics.highestRecordedSpeed,
    dataQuality,
  });
});

/**
 * GET /api/master/download
 * Download updated Master Excel workbook from historical MongoDB data.
 */
const downloadMasterExcel = asyncHandler(async (req, res) => {
  const buffer = await generateMasterExcel();
  await recordAudit({
    action: 'MASTER_DOWNLOADED',
    entityType: 'MasterExcel',
    actor: getActor(req),
    summary: 'Downloaded Master Excel workbook.',
    req,
  });
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', 'attachment; filename="drivesafe-master-excel.xlsx"');
  res.setHeader('Content-Length', String(buffer.length));
  res.send(buffer);
});

/**
 * GET /api/uploads
 * List Master Excel upload history.
 */
const listUploads = asyncHandler(async (req, res) => {
  const uploads = await UploadHistory.find({}).sort({ createdAt: -1 }).limit(100).lean();
  res.json({
    success: true,
    count: uploads.length,
    uploads: uploads.map((u) => ({
      id: String(u._id),
      file: u.fileName,
      period: u.period,
      periodsCovered: u.periodsCovered,
      format: u.format,
      uploadedAt: u.createdAt,
      employees: u.employeesCount,
      violations: u.totalViolations,
      emptyRowsRemoved: u.emptyRowsRemoved,
      missingIdCount: u.missingIdCount,
      invalidRowCount: u.invalidRowCount,
      duplicateRowCount: u.duplicateRowCount,
      status: u.status,
      uploadedBy: u.uploadedBy,
      reportId: u.reportId ? String(u.reportId) : null,
    })),
  });
});

/**
 * DELETE /api/uploads/:uploadId
 * Remove a saved upload file, rebuild affected summaries, clean orphaned employees/approvals,
 * recalculate all historical policy triggers, and return updated Master Excel & analytics state.
 */
const deleteUpload = asyncHandler(async (req, res) => {
  const { uploadId } = req.params;
  const activeReportId = req.query.reportId ? String(req.query.reportId).trim() : null;

  if (!mongoose.Types.ObjectId.isValid(uploadId)) {
    throw ApiError.badRequest('Invalid upload ID.');
  }

  const upload = await UploadHistory.findById(uploadId);
  if (!upload || upload.status === 'Deleted') {
    throw ApiError.notFound('Upload record not found or already removed.');
  }

  const affectedPeriods = [...new Set([upload.period, ...(upload.periodsCovered || [])])];

  // 1) Find all distinct (period, employeeKey) rows touched by this upload before deleting
  const touchedKeys = await ViolationRecord.find(
    { uploadId: upload._id },
    { period: 1, employeeKey: 1, employeeId: 1 }
  ).lean();
  const touchedPairs = new Map();
  for (const r of touchedKeys) {
    touchedPairs.set(`${r.period}|${r.employeeKey}`, { period: r.period, employeeKey: r.employeeKey, employeeId: r.employeeId });
  }

  // 2) Delete this upload's violation records & file blob, mark upload deleted
  await ViolationRecord.deleteMany({ uploadId: upload._id });
  await UploadFile.deleteOne({ uploadId: upload._id });
  upload.status = 'Deleted';
  await upload.save();

  // 3) Remove or rebuild MonthlySummary rows touched by this upload
  await MonthlySummary.deleteMany({ uploadId: upload._id });
  for (const { period, employeeKey, employeeId } of touchedPairs.values()) {
    if (!employeeId) {
      await MonthlySummary.deleteOne({ period, employeeKey });
      await HrApproval.deleteOne({ period, employeeKey });
      continue;
    }
    const remaining = await ViolationRecord.find({
      period,
      employeeKey,
      isDuplicate: false,
    }).lean();

    if (!remaining.length) {
      await MonthlySummary.deleteOne({ period, employeeKey });
      await HrApproval.deleteOne({ period, employeeKey });
      continue;
    }

    const totalViol = remaining.reduce((s, x) => s + (Number(x.violationCount) || 0), 0);
    const speeds = remaining.map((x) => x.recordedSpeed).filter((v) => v !== null && v !== undefined);
    const highestSpeed = speeds.length ? Math.max(...speeds) : null;
    const avgSpeed = speeds.length ? Number((speeds.reduce((a, b) => a + b, 0) / speeds.length).toFixed(1)) : null;
    const topSpeedRec = highestSpeed !== null ? remaining.find((x) => x.recordedSpeed === highestSpeed) : null;
    const speedLimit = topSpeedRec?.speedLimit ?? remaining.find((x) => x.speedLimit !== null)?.speedLimit ?? null;
    const latestRec = remaining[remaining.length - 1];

    await MonthlySummary.findOneAndUpdate(
      { period, employeeKey },
      {
        $set: {
          employeeId: employeeId || latestRec.employeeId,
          name: latestRec.employeeName,
          department: latestRec.department,
          vehicle: latestRec.vehicleNumber,
          violations: totalViol,
          highestSpeed,
          speedLimit,
          avgSpeed,
          recordCount: remaining.length,
          uploadId: latestRec.uploadId,
          dataIssues: [...new Set(remaining.flatMap((x) => x.dataIssues || []))],
        },
      },
      { upsert: true }
    );
  }

  // 4) Remove orphaned master Employee documents and refresh remaining employee totals
  const activeEmployeeIds = await MonthlySummary.distinct('employeeId', { employeeId: { $ne: null } });
  await Employee.deleteMany({ employeeId: { $nin: activeEmployeeIds } });

  for (const empId of activeEmployeeIds) {
    const empSummaries = await MonthlySummary.find({ employeeId: empId }).lean();
    const empPeriods = empSummaries.map((s) => s.period).sort(comparePeriods);
    const totalHistorical = empSummaries.reduce((s, x) => s + (Number(x.violations) || 0), 0);
    const empHighest = empSummaries.reduce(
      (max, x) => (x.highestSpeed !== null && (max === null || x.highestSpeed > max) ? x.highestSpeed : max),
      null
    );
    await Employee.updateOne(
      { employeeId: empId },
      {
        $set: {
          firstSeenPeriod: empPeriods[0] || null,
          lastSeenPeriod: empPeriods[empPeriods.length - 1] || null,
          totalHistoricalViolations: totalHistorical,
          highestRecordedSpeed: empHighest,
        },
      }
    );
  }

  // 5) Recalculate all remaining periods & rebuild Master metadata
  const recalculated = await recalculateAllHistoricalSummaries();
  const master = await buildMasterMetadata();

  // Compute updated analytics for the active period (or latest remaining period)
  const targetPeriod = recalculated.periods.includes(upload.period)
    ? upload.period
    : recalculated.periods[recalculated.periods.length - 1] || upload.period;
  const targetRows = recalculated.records.find((r) => r.period === targetPeriod)?.employees || [];
  const remainingViolRecords = await ViolationRecord.find({ period: targetPeriod }).lean();

  // Recompute dataQuality from remaining upload history + violation records (never reset to 0!)
  const remainingUploads = await UploadHistory.find({
    period: targetPeriod,
    status: { $ne: 'Deleted' },
  }).lean();
  const missingIdsList = remainingViolRecords
    .filter((r) => !r.employeeId && !r.isDuplicate)
    .map((r) => ({
      rowNumber: r.sourceRowNumber,
      employeeName: r.employeeName,
      department: r.department,
      vehicleNumber: r.vehicleNumber,
      violationDate: r.violationDate,
      violationCount: r.violationCount,
      reason: 'Vehicle Owner / Employee ID is blank',
    }));
  const duplicateRecordsList = remainingViolRecords
    .filter((r) => r.isDuplicate)
    .map((r) => ({
      rowNumber: r.sourceRowNumber,
      duplicateOfRow: r.duplicateOfRow,
      employeeId: r.employeeId,
      employeeName: r.employeeName,
      period: r.period,
      violationDate: r.violationDate,
      violationTime: r.violationTime,
      recordedSpeed: r.recordedSpeed,
      vehicleNumber: r.vehicleNumber,
      violationCount: r.violationCount,
      reason: (r.dataIssues || []).find((i) => i.includes('Duplicate')) || 'Duplicate record',
    }));
  const recomputedDataQuality = {
    rawRowCount: remainingUploads.reduce((s, u) => s + (u.rawRowCount || 0), 0),
    validRowCount: remainingViolRecords.filter((r) => !r.isDuplicate).length,
    emptyRowsRemoved: remainingUploads.reduce((s, u) => s + (u.emptyRowsRemoved || 0), 0),
    missingIds: missingIdsList,
    missingIdCount: missingIdsList.length,
    duplicateRecords: duplicateRecordsList,
    duplicateRowCount: duplicateRecordsList.length,
    invalidRowCount: remainingUploads.reduce((s, u) => s + (u.invalidRowCount || 0), 0),
  };

  const analytics = computeAnalytics(targetRows, remainingViolRecords, recomputedDataQuality);

  // 6) Keep HR approvals in sync for affected periods
  for (const p of affectedPeriods) {
    const pRows = recalculated.records.find((r) => r.period === p)?.employees || [];
    const validKeys = new Set(pRows.filter((e) => e.requiresHrApproval).map((e) => e.key));
    await HrApproval.deleteMany({ period: p, employeeKey: { $nin: [...validKeys] } });
    for (const emp of pRows.filter((e) => e.requiresHrApproval)) {
      await HrApproval.updateOne(
        { period: p, employeeKey: emp.key },
        {
          $set: {
            employeeId: emp.id,
            employeeName: emp.name,
            department: emp.department,
            violations: emp.violations,
            quarterly: emp.quarterly,
            statuses: emp.statuses,
            recommendedAction: emp.action,
            policyTriggers: emp.policyTriggers || [],
          },
        }
      );
    }
  }

  // 7) Update active historical AnalysisReport if provided
  if (activeReportId && mongoose.Types.ObjectId.isValid(activeReportId)) {
    await AnalysisReport.findOneAndUpdate(
      { _id: activeReportId, maintainMaster: true },
      {
        $set: {
          records: recalculated.records,
          trends: recalculated.trends,
          master,
          summary: analytics.summary,
          departments: analytics.departments,
          repeatOffenders: analytics.repeatOffenders,
          highestRecordedSpeed: analytics.highestRecordedSpeed,
          dataQuality: recomputedDataQuality,
        },
      }
    );
  }

  await recordAudit({
    action: 'EXCEL_DELETED',
    entityType: 'UploadHistory',
    entityId: upload._id,
    period: upload.period,
    actor: getActor(req),
    summary: `Removed upload "${upload.fileName}" for ${periodLabel(upload.period)} and recalculated historical records.`,
    details: { remainingPeriods: recalculated.periods, remainingEmployees: master.employees },
    req,
  });

  res.json({
    success: true,
    message: `Removed "${upload.fileName}" and recalculated analytics.`,
    deletedUploadId: String(upload._id),
    records: recalculated.records,
    trends: recalculated.trends,
    master,
    summary: analytics.summary,
    departments: analytics.departments,
    repeatOffenders: analytics.repeatOffenders,
    highestRecordedSpeed: analytics.highestRecordedSpeed,
    dataQuality: recomputedDataQuality,
  });
});

/**
 * GET /api/uploads/:uploadId/download
 * Download the exact saved Excel file from UploadFile (or reconstruct an .xlsx
 * from preserved originalRow entries for older uploads created before blob storage).
 */
const downloadSavedUpload = asyncHandler(async (req, res) => {
  const { uploadId } = req.params;
  if (!mongoose.Types.ObjectId.isValid(uploadId)) {
    throw ApiError.badRequest('Invalid upload ID.');
  }

  const upload = await UploadHistory.findById(uploadId).lean();
  if (!upload || upload.status === 'Deleted') {
    throw ApiError.notFound('Saved upload file not found.');
  }

  const safeName = String(upload.fileName || `drivesafe-upload-${upload.period}.xlsx`)
    .replace(/["\r\n]/g, '')
    .trim();

  const storedFile = await UploadFile.findOne({ uploadId: upload._id });
  if (storedFile && storedFile.buffer && storedFile.buffer.length > 0) {
    await recordAudit({
      action: 'REPORT_DOWNLOADED',
      entityType: 'UploadHistory',
      entityId: upload._id,
      period: upload.period,
      actor: getActor(req),
      summary: `Downloaded saved upload file "${upload.fileName}" (${periodLabel(upload.period)}).`,
      req,
    });
    const contentType =
      storedFile.mimeType ||
      (safeName.toLowerCase().endsWith('.xls')
        ? 'application/vnd.ms-excel'
        : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Type', contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
    res.setHeader('Content-Length', String(storedFile.buffer.length));
    return res.send(storedFile.buffer);
  }

  // Fallback for legacy uploads before UploadFile storage: rebuild clean .xlsx from preserved originalRows
  const rows = await ViolationRecord.find({ uploadId: upload._id })
    .sort({ sourceRowNumber: 1 })
    .lean();
  if (!rows.length) {
    throw ApiError.notFound('No stored file content is available for this upload.');
  }

  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(periodLabel(upload.period));
  const headers =
    upload.detectedHeaders && upload.detectedHeaders.length
      ? upload.detectedHeaders
      : Object.keys(rows[0].originalRow || {});
  ws.addRow(headers);
  for (const r of rows) {
    ws.addRow(headers.map((h) => r.originalRow?.[h] ?? ''));
  }
  const reconstructed = Buffer.from(await wb.xlsx.writeBuffer());
  const outName = safeName.toLowerCase().endsWith('.xlsx') ? safeName : `${safeName.replace(/\.xls$/i, '')}.xlsx`;

  await recordAudit({
    action: 'REPORT_DOWNLOADED',
    entityType: 'UploadHistory',
    entityId: upload._id,
    period: upload.period,
    actor: getActor(req),
    summary: `Downloaded reconstructed Excel file for "${upload.fileName}" (${periodLabel(upload.period)}).`,
    req,
  });

  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${outName}"`);
  res.setHeader('Content-Length', String(reconstructed.length));
  return res.send(reconstructed);
});

/**
 * POST /api/uploads/:uploadId/replace
 * Safely replace a mistakenly uploaded saved Excel file with a corrected workbook.
 * Re-validates the new file, removes the old file's data, merges the corrected file,
 * recalculates ALL historical policy rules, and returns the updated Report JSON.
 */
const replaceUpload = asyncHandler(async (req, res) => {
  const { uploadId } = req.params;
  if (!mongoose.Types.ObjectId.isValid(uploadId)) {
    throw ApiError.badRequest('Invalid upload ID.');
  }
  if (!req.file) {
    throw ApiError.badRequest('Please choose a corrected Excel workbook (.xlsx or .xls) to replace the file.');
  }

  const oldUpload = await UploadHistory.findById(uploadId);
  if (!oldUpload || oldUpload.status === 'Deleted') {
    throw ApiError.notFound('Saved upload record not found or already deleted.');
  }

  let period = oldUpload.period;
  if (req.body.month && req.body.year) {
    try {
      period = toPeriod(req.body.year, req.body.month);
    } catch (err) {
      throw ApiError.badRequest(`Invalid reporting period: ${err.message}`);
    }
  }

  // First parse/validate the replacement file BEFORE touching old data!
  const { parseExcelWorkbook } = require('../services/excelParserService');
  await parseExcelWorkbook(req.file.buffer, req.file.originalname, {
    defaultPeriod: period,
    columnMapping: req.body.columnMapping || null,
    sheetName: req.body.sheetName || null,
  });

  // Remove old upload's records & blob cleanly
  await ViolationRecord.deleteMany({ uploadId: oldUpload._id });
  await MonthlySummary.deleteMany({ uploadId: oldUpload._id });
  await UploadFile.deleteOne({ uploadId: oldUpload._id });
  oldUpload.status = 'Superseded';
  await oldUpload.save();

  // Remove orphaned Employee / HrApproval rows from the old period before re-merging
  const activeEmpIds = await MonthlySummary.distinct('employeeId', { employeeId: { $ne: null } });
  await Employee.deleteMany({ employeeId: { $nin: activeEmpIds } });
  await HrApproval.deleteMany({ period: oldUpload.period });

  // Run full YES-mode analysis on the corrected workbook
  const report = await runAnalysis({
    file: req.file,
    period,
    maintainMaster: true,
    columnMapping: req.body.columnMapping || null,
    sheetName: req.body.sheetName || null,
    format: req.body.format || null,
    allowReplace: true,
    actor: getActor(req),
    req,
  });

  res.json({
    ...report,
    message: `Replaced "${oldUpload.fileName}" with "${req.file.originalname}" and recalculated all analytics.`,
  });
});

module.exports = {
  getMasterStatus,
  getLiveMasterReport,
  downloadMasterExcel,
  listUploads,
  downloadSavedUpload,
  replaceUpload,
  deleteUpload,
};
