const express = require('express');
const { body, param } = require('express-validator');
const validate = require('../middleware/validate');
const { requireAuth, requireRole } = require('../middleware/auth');
const { ROLES } = require('../config/policy');
const hrApprovalController = require('../controllers/hrApprovalController');

const router = express.Router();

router.get(
  '/',
  requireAuth,
  requireRole(ROLES.ADMIN, ROLES.HR, ROLES.SAFETY),
  hrApprovalController.listApprovals
);

router.patch(
  '/:approvalId',
  requireAuth,
  requireRole(ROLES.ADMIN, ROLES.HR),
  [
    param('approvalId').isMongoId().withMessage('Invalid HR approval ID.'),
    body('approvalStatus')
      .isIn(['Pending', 'Approved', 'Rejected', 'Deferred', 'Modified'])
      .withMessage('approvalStatus must be Pending, Approved, Rejected, Deferred, or Modified.'),
    body('approvedAction').optional().trim().isLength({ max: 400 }),
    body('comments').optional().trim().isLength({ max: 1000 }),
  ],
  validate,
  hrApprovalController.reviewApproval
);

module.exports = router;
