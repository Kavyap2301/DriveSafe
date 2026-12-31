const mongoose = require('mongoose');
const AnalysisReport = require('../models/AnalysisReport');
const ApiError = require('../utils/ApiError');
const asyncHandler = require('../utils/asyncHandler');
const { toPeriod, isValidPeriod, periodLabel } = require('../utils/period');
const { getActor } = require('../middleware/auth');
const { previewColumns } = require('../services/excelParserService');
const { runAnalysis, runBatchAnalysis, formatReportResponse } = require('../services/analysisService');
const { generateHighlightedExcel, generateMasterExcel } = require('../services/excelExportService');
const { generatePolicyPdf } = require('../services/pdfReportService');
const { askAssistant } = require('../services/aiAssistantService');
const { recordAudit } = require('../services/auditService');

function parseBooleanFlag(val, fallback = false) {
  if (val === undefined || val === null || val === '') return fallback;
  return ['true', '1', 'yes', 'on'].includes(String(val).trim().toLowerCase());
}

/**
 * POST /api/analysis/preview-columns
 * Inspect headers & auto-detected mapping for any Excel workbook before uploading.
 */
const previewWorkbookColumns = asyncHandler(async (req, res) => {
  if (!req.file) {
    throw ApiError.badRequest('Please attach an Excel file (.xlsx or .xls) to preview.');
  }
  const sheetName = req.body?.sheetName || null;
  const preview = await previewColumns(req.file.buffer, req.file.originalname, sheetName);
  res.json({ success: true, ...preview });
});

/**
 * POST /api/analysis
 * Exact contract expected by existing DriveSafe Pro frontend (`src/analysis.ts`):
 * multipart/form-data: file, month, year, maintainMaster ('true'|'false')
 * Optional: columnMapping (JSON), sheetName, format, allowReplace ('true'|'false')
 */
const analyzeWorkbook = asyncHandler(async (req, res) => {
  if (!req.file) {
    throw ApiError.badRequest('Please select an Excel workbook (.xlsx or .xls) to upload.');
  }

  const month = req.body.month;
  const year = req.body.year;
  let period;
  try {
    period = toPeriod(year, month);
  } catch (err) {
    throw ApiError.badRequest(`Invalid reporting period: ${err.message}`);
  }

  const maintainMaster = parseBooleanFlag(req.body.maintainMaster, false);
  const allowReplace = parseBooleanFlag(req.body.allowReplace, false);
  const includeMissing = parseBooleanFlag(req.body.includeMissing, false);
  const actor = getActor(req);

  // Only Admin/HR/Safety can replace an already-merged historical period when authenticated
  if (allowReplace && req.user && !['Admin', 'HR', 'Safety'].includes(req.user.role)) {
    throw ApiError.forbidden('You do not have permission to replace an existing monthly upload.');
  }

  const report = await runAnalysis({
    file: req.file,
    period,
    maintainMaster,
    columnMapping: req.body.columnMapping || null,
    sheetName: req.body.sheetName || null,
    format: req.body.format || null,
    allowReplace,
    includeMissing,
    actor,
    req,
  });

  res.status(201).json(report);
});

/**
 * POST /api/analysis/batch
 * Analyze multiple Excel workbooks and/or multiple selected months together.
 */
const analyzeBatch = asyncHandler(async (req, res) => {
  const files = req.files || [];
  if (!files.length) {
    throw ApiError.badRequest('Please select at least one Excel workbook (.xlsx or .xls) to analyze.');
  }

  const year = Number(req.body.year);
  const fallbackMonth = Number(req.body.month) || 1;
  let defaultPeriod;
  try {
    defaultPeriod = toPeriod(year, fallbackMonth);
  } catch (err) {
    throw ApiError.badRequest(`Invalid reporting year/month: ${err.message}`);
  }

  let selectedMonths = [];
  if (req.body.months) {
    try {
      const raw = typeof req.body.months === 'string' && req.body.months.trim().startsWith('[')
        ? JSON.parse(req.body.months)
        : String(req.body.months).split(',');
      selectedMonths = raw.map((m) => Number(String(m).trim())).filter((m) => Number.isInteger(m) && m >= 1 && m <= 12);
    } catch {
      selectedMonths = [];
    }
  }
  const periods = selectedMonths.map((m) => toPeriod(year, m));
  const maintainMaster = parseBooleanFlag(req.body.maintainMaster, false);
  const allowReplace = parseBooleanFlag(req.body.allowReplace, false);
  const includeMissing = parseBooleanFlag(req.body.includeMissing, false);

  const report = await runBatchAnalysis({
    files,
    periods,
    defaultPeriod,
    maintainMaster,
    allowReplace,
    includeMissing,
    actor: getActor(req),
    req,
  });

  res.status(201).json(report);
});

/**
 * GET /api/analysis
 * List saved analysis reports (paginated).
 */
const listReports = asyncHandler(async (req, res) => {
  const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
  const limit = Math.min(50, Math.max(1, Number.parseInt(req.query.limit, 10) || 20));
  const filter = {};
  if (req.query.period && isValidPeriod(req.query.period)) filter.period = req.query.period;
  if (req.query.mode === 'historical' || req.query.mode === 'current-only') filter.mode = req.query.mode;

  const [items, total] = await Promise.all([
    AnalysisReport.find(filter)
      .select('-originalRows -records')
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
    AnalysisReport.countDocuments(filter),
  ]);

  res.json({
    success: true,
    page,
    limit,
    total,
    reports: items.map((doc) => ({
      id: String(doc._id),
      file: doc.file,
      period: doc.period,
      mode: doc.mode,
      maintainMaster: doc.maintainMaster,
      format: doc.format,
      summary: doc.summary,
      createdAt: doc.createdAt,
    })),
  });
});

/**
 * GET /api/analysis/:reportId
 * Retrieve a complete analysis report (matching frontend shape).
 */
const getReport = asyncHandler(async (req, res) => {
  const { reportId } = req.params;
  if (!mongoose.Types.ObjectId.isValid(reportId)) {
    throw ApiError.badRequest('Invalid report ID.');
  }
  const reportDoc = await AnalysisReport.findById(reportId);
  if (!reportDoc) {
    throw ApiError.notFound('Analysis report not found or has expired.');
  }
  res.json(formatReportResponse(reportDoc));
});

/**
 * POST /api/analysis/:reportId/assistant
 * Exact contract expected by existing DriveSafe Pro frontend:
 * Body: { question: string }
 * Response: { text: string, table?: { columns: string[], rows: (string|number)[][] } }
 */
const askReportAssistant = asyncHandler(async (req, res) => {
  const { reportId } = req.params;
  const { question } = req.body;

  if (!mongoose.Types.ObjectId.isValid(reportId)) {
    throw ApiError.badRequest('Invalid report ID.');
  }
  const reportDoc = await AnalysisReport.findById(reportId).lean();
  if (!reportDoc) {
    throw ApiError.notFound('Analysis report not found or has expired.');
  }

  const answer = await askAssistant(reportDoc, question);

  await recordAudit({
    action: 'AI_QUERY',
    entityType: 'AnalysisReport',
    entityId: reportDoc._id,
    period: reportDoc.period,
    actor: getActor(req),
    summary: `Asked DriveSafe AI on report ${reportDoc.period}: "${String(question).slice(0, 120)}"`,
    details: { source: answer.source },
    req,
  });

  res.json(answer);
});

/**
 * GET /api/analysis/:reportId/downloads/:kind?period=YYYY-MM
 * Exact contract expected by existing DriveSafe Pro frontend.
 * kind: 'highlighted-excel' | 'policy-pdf' | 'master-excel'
 */
const downloadReportFile = asyncHandler(async (req, res) => {
  const { reportId, kind } = req.params;
  const requestedPeriod = req.query.period ? String(req.query.period).trim() : null;

  if (!mongoose.Types.ObjectId.isValid(reportId)) {
    throw ApiError.badRequest('Invalid report ID.');
  }
  if (!['highlighted-excel', 'policy-pdf', 'master-excel'].includes(kind)) {
    throw ApiError.badRequest(`Unsupported download kind "${kind}". Use highlighted-excel, policy-pdf, or master-excel.`);
  }

  const reportDoc = await AnalysisReport.findById(reportId).lean();
  if (!reportDoc) {
    throw ApiError.notFound('Analysis report not found or has expired.');
  }

  const targetPeriod = requestedPeriod && isValidPeriod(requestedPeriod) ? requestedPeriod : reportDoc.period;
  const actor = getActor(req);

  if (kind === 'highlighted-excel') {
    const buffer = await generateHighlightedExcel(reportDoc, targetPeriod);
    await recordAudit({
      action: 'REPORT_DOWNLOADED',
      entityType: 'AnalysisReport',
      entityId: reportDoc._id,
      period: targetPeriod,
      actor,
      summary: `Downloaded Highlighted Excel for ${periodLabel(targetPeriod)}.`,
      details: { kind },
      req,
    });
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="drivesafe-highlighted-${targetPeriod}.xlsx"`);
    res.setHeader('Content-Length', String(buffer.length));
    return res.send(buffer);
  }

  if (kind === 'policy-pdf') {
    const buffer = await generatePolicyPdf(reportDoc, targetPeriod);
    await recordAudit({
      action: 'REPORT_DOWNLOADED',
      entityType: 'AnalysisReport',
      entityId: reportDoc._id,
      period: targetPeriod,
      actor,
      summary: `Downloaded Policy Analysis PDF for ${periodLabel(targetPeriod)}.`,
      details: { kind },
      req,
    });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="drivesafe-policy-report-${targetPeriod}.pdf"`);
    res.setHeader('Content-Length', String(buffer.length));
    return res.send(buffer);
  }

  // master-excel (YES mode only!)
  if (!reportDoc.maintainMaster) {
    throw ApiError.badRequest('Master Excel download is only available in "Yes, maintain history" mode.');
  }
  const buffer = await generateMasterExcel();
  await recordAudit({
    action: 'MASTER_DOWNLOADED',
    entityType: 'MasterExcel',
    period: targetPeriod,
    actor,
    summary: `Downloaded updated Master Excel workbook.`,
    details: { kind, reportId: String(reportDoc._id) },
    req,
  });
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="drivesafe-master-excel-${targetPeriod}.xlsx"`);
  res.setHeader('Content-Length', String(buffer.length));
  return res.send(buffer);
});

module.exports = {
  previewWorkbookColumns,
  analyzeWorkbook,
  analyzeBatch,
  listReports,
  getReport,
  askReportAssistant,
  downloadReportFile,
};
