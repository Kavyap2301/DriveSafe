const express = require('express');
const { requireAuth, requireRole } = require('../middleware/auth');
const { ROLES } = require('../config/policy');
const auditController = require('../controllers/auditController');

const router = express.Router();

router.get('/', requireAuth, requireRole(ROLES.ADMIN, ROLES.HR), auditController.listAuditLogs);

module.exports = router;
