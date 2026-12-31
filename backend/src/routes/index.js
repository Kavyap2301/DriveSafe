const express = require('express');
const mongoose = require('mongoose');
const env = require('../config/env');
const { POLICY_META, HR_APPROVAL_DISCLAIMER } = require('../config/policy');
const authRoutes = require('./authRoutes');
const analysisRoutes = require('./analysisRoutes');
const employeeRoutes = require('./employeeRoutes');
const policyRoutes = require('./policyRoutes');
const masterRoutes = require('./masterRoutes');
const hrApprovalRoutes = require('./hrApprovalRoutes');
const auditRoutes = require('./auditRoutes');
const { workspaceAuth } = require('../middleware/auth');
const policyController = require('../controllers/policyController');

const router = express.Router();

router.get('/health', (req, res) => {
  const dbReady = mongoose.connection.readyState === 1;
  res.status(dbReady ? 200 : 503).json({
    success: dbReady,
    service: 'DriveSafe Pro Backend API',
    status: dbReady ? 'healthy' : 'degraded',
    database: dbReady ? 'connected' : 'disconnected',
    aiMode: env.geminiApiKey ? 'gemini' : env.openaiApiKey ? 'openai' : 'rule-based',
    timestamp: new Date().toISOString(),
  });
});

router.get('/policy/rules', (req, res) => {
  res.json({
    success: true,
    monthlyThreshold: 3,
    quarterlyThreshold: 7,
    quarters: [
      { key: 'Q1', range: 'Jan–Mar' },
      { key: 'Q2', range: 'Apr–Jun' },
      { key: 'Q3', range: 'Jul–Sep' },
      { key: 'Q4', range: 'Oct–Dec' },
    ],
    statuses: POLICY_META,
    disclaimer: HR_APPROVAL_DISCLAIMER,
  });
});

router.use('/auth', authRoutes);
router.use('/analysis', analysisRoutes);
router.use('/employees', employeeRoutes);
router.use('/policy', policyRoutes);
router.get('/departments', workspaceAuth, policyController.getDepartmentAnalysis);
router.use('/', masterRoutes); // /master, /master/download, /uploads
router.use('/hr-approvals', hrApprovalRoutes);
router.use('/audit-logs', auditRoutes);

module.exports = router;
