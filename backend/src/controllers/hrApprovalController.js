const mongoose = require('mongoose');
const HrApproval = require('../models/HrApproval');
const ApiError = require('../utils/ApiError');
const asyncHandler = require('../utils/asyncHandler');
const { isValidPeriod } = require('../utils/period');
const { getActor } = require('../middleware/auth');
const { recordAudit } = require('../services/auditService');

/**
 * GET /api/hr-approvals?period=YYYY-MM&status=Pending
 */
const listApprovals = asyncHandler(async (req, res) => {
  const { period, status, department } = req.query;
  const filter = {};
  if (period) {
    if (!isValidPeriod(period)) throw ApiError.badRequest('Invalid period format. Use YYYY-MM.');
    filter.period = period;
  }
  if (status) filter.approvalStatus = status;
  if (department) filter.department = department;

  const approvals = await HrApproval.find(filter).sort({ createdAt: -1 }).lean();
  res.json({
    success: true,
    count: approvals.length,
    approvals,
  });
});

/**
 * PATCH /api/hr-approvals/:approvalId
 * Authorized HR or Admin reviews/approves/rejects/defers/modifies a recommended policy action.
 */
const reviewApproval = asyncHandler(async (req, res) => {
  const { approvalId } = req.params;
  const { approvalStatus, approvedAction = '', comments = '' } = req.body;

  if (!mongoose.Types.ObjectId.isValid(approvalId)) {
    throw ApiError.badRequest('Invalid HR approval ID.');
  }

  const approval = await HrApproval.findById(approvalId);
  if (!approval) {
    throw ApiError.notFound('HR approval record not found.');
  }

  const previousStatus = approval.approvalStatus;
  approval.approvalStatus = approvalStatus;
  approval.approvedAction = String(approvedAction || approval.recommendedAction).trim();
  approval.comments = String(comments).trim();
  approval.reviewedBy = getActor(req);
  approval.reviewedAt = new Date();
  await approval.save();

  await recordAudit({
    action: 'HR_APPROVAL_UPDATED',
    entityType: 'HrApproval',
    entityId: approval._id,
    period: approval.period,
    actor: getActor(req),
    summary: `HR action for ${approval.employeeName} (${approval.employeeId || 'Missing ID'}, ${approval.period}) changed from ${previousStatus} to ${approvalStatus}.`,
    details: {
      previousStatus,
      newStatus: approvalStatus,
      recommendedAction: approval.recommendedAction,
      approvedAction: approval.approvedAction,
      comments: approval.comments,
    },
    req,
  });

  res.json({ success: true, approval });
});

module.exports = { listApprovals, reviewApproval };
