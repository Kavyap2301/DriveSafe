const express = require('express');
const { param } = require('express-validator');
const validate = require('../middleware/validate');
const { workspaceAuth, requireWorkspaceOrRole } = require('../middleware/auth');
const { handleExcelUpload } = require('../middleware/upload');
const { ROLES } = require('../config/policy');
const masterController = require('../controllers/masterController');

const router = express.Router();

router.get('/master', workspaceAuth, masterController.getMasterStatus);
router.get('/master/report', workspaceAuth, masterController.getLiveMasterReport);
router.get('/master/download', workspaceAuth, masterController.downloadMasterExcel);
router.get('/uploads', workspaceAuth, masterController.listUploads);

router.get(
  '/uploads/:uploadId/download',
  workspaceAuth,
  [param('uploadId').isMongoId().withMessage('Invalid upload ID.')],
  validate,
  masterController.downloadSavedUpload
);

router.post(
  '/uploads/:uploadId/replace',
  workspaceAuth,
  requireWorkspaceOrRole(ROLES.ADMIN, ROLES.HR, ROLES.SAFETY),
  handleExcelUpload,
  [param('uploadId').isMongoId().withMessage('Invalid upload ID.')],
  validate,
  masterController.replaceUpload
);

router.delete(
  '/uploads/:uploadId',
  workspaceAuth,
  requireWorkspaceOrRole(ROLES.ADMIN, ROLES.HR, ROLES.SAFETY),
  [param('uploadId').isMongoId().withMessage('Invalid upload ID.')],
  validate,
  masterController.deleteUpload
);

module.exports = router;
