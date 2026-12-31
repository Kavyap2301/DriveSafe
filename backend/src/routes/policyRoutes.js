const express = require('express');
const { workspaceAuth } = require('../middleware/auth');
const policyController = require('../controllers/policyController');

const router = express.Router();

router.get('/findings', workspaceAuth, policyController.getPolicyFindings);
router.get('/departments', workspaceAuth, policyController.getDepartmentAnalysis);

module.exports = router;
