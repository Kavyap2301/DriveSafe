const express = require('express');
const { body, param } = require('express-validator');
const validate = require('../middleware/validate');
const { handleExcelUpload, handleMultiExcelUpload } = require('../middleware/upload');
const { workspaceAuth } = require('../middleware/auth');
const analysisController = require('../controllers/analysisController');

const router = express.Router();

// Inspect Excel headers & auto-detected mapping
router.post('/preview-columns', workspaceAuth, handleExcelUpload, analysisController.previewWorkbookColumns);

// Primary frontend contract: POST /api/analysis
router.post(
  '/',
  workspaceAuth,
  handleExcelUpload,
  [
    body('month').isInt({ min: 1, max: 12 }).withMessage('Month must be an integer between 1 and 12.'),
    body('year').isInt({ min: 1990, max: 2100 }).withMessage('Year must be a valid four-digit year.'),
    body('maintainMaster').optional().isIn(['true', 'false', '1', '0', 'yes', 'no', true, false]),
    body('format').optional().isIn(['transaction', 'monthly-summary', '']),
  ],
  validate,
  analysisController.analyzeWorkbook
);

// Batch multi-file / multi-month analysis: POST /api/analysis/batch
router.post(
  '/batch',
  workspaceAuth,
  handleMultiExcelUpload,
  [
    body('year').isInt({ min: 1990, max: 2100 }).withMessage('Year must be a valid four-digit year.'),
    body('month').optional().isInt({ min: 1, max: 12 }).withMessage('Month must be between 1 and 12.'),
    body('maintainMaster').optional().isIn(['true', 'false', '1', '0', 'yes', 'no', true, false]),
  ],
  validate,
  analysisController.analyzeBatch
);

// List saved analysis reports
router.get('/', workspaceAuth, analysisController.listReports);

// Retrieve a report by ID
router.get(
  '/:reportId',
  workspaceAuth,
  [param('reportId').isMongoId().withMessage('Invalid report ID.')],
  validate,
  analysisController.getReport
);

// Primary frontend contract: POST /api/analysis/:reportId/assistant
router.post(
  '/:reportId/assistant',
  workspaceAuth,
  [
    param('reportId').isMongoId().withMessage('Invalid report ID.'),
    body('question').trim().isLength({ min: 1, max: 2000 }).withMessage('Please enter a question (max 2000 characters).'),
  ],
  validate,
  analysisController.askReportAssistant
);

// Primary frontend contract: GET /api/analysis/:reportId/downloads/:kind?period=YYYY-MM
router.get(
  '/:reportId/downloads/:kind',
  workspaceAuth,
  [
    param('reportId').isMongoId().withMessage('Invalid report ID.'),
    param('kind').isIn(['highlighted-excel', 'policy-pdf', 'master-excel']).withMessage('Invalid download kind.'),
  ],
  validate,
  analysisController.downloadReportFile
);

module.exports = router;
