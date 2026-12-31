const express = require('express');
const { body, param } = require('express-validator');
const validate = require('../middleware/validate');
const { requireAuth, requireRole, workspaceAuth } = require('../middleware/auth');
const { ROLES } = require('../config/policy');
const employeeController = require('../controllers/employeeController');

const router = express.Router();

router.get('/', workspaceAuth, employeeController.listEmployees);
router.get('/:employeeId/history', workspaceAuth, employeeController.getEmployeeHistory);

router.patch(
  '/:employeeId',
  requireAuth,
  requireRole(ROLES.ADMIN, ROLES.HR, ROLES.SAFETY),
  [
    body('name').optional().trim().isLength({ min: 1, max: 120 }),
    body('department').optional().trim().isLength({ min: 1, max: 120 }),
    body('vehicleNumber').optional().trim().isLength({ max: 40 }),
    body('notes').optional().trim().isLength({ max: 500 }),
  ],
  validate,
  employeeController.correctEmployee
);

router.patch(
  '/records/:recordId/assign-id',
  requireAuth,
  requireRole(ROLES.ADMIN, ROLES.HR, ROLES.SAFETY, ROLES.SECURITY),
  [
    param('recordId').isMongoId().withMessage('Invalid violation record ID.'),
    body('employeeId').trim().isLength({ min: 1, max: 60 }).withMessage('Employee ID is required.'),
  ],
  validate,
  employeeController.assignMissingEmployeeId
);

module.exports = router;
