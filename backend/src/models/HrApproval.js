const mongoose = require('mongoose');

const hrApprovalSchema = new mongoose.Schema(
  {
    reportId: { type: mongoose.Schema.Types.ObjectId, ref: 'AnalysisReport', required: true, index: true },
    period: { type: String, required: true, index: true },
    employeeKey: { type: String, required: true, index: true },
    employeeId: { type: String, default: null, uppercase: true, trim: true, index: true },
    employeeName: { type: String, required: true, trim: true },
    department: { type: String, default: 'Unassigned', trim: true },
    violations: { type: Number, required: true },
    quarterly: { type: Number, default: null },
    statuses: { type: [String], default: [] },
    recommendedAction: { type: String, required: true },
    policyTriggers: { type: [mongoose.Schema.Types.Mixed], default: [] },
    approvalStatus: {
      type: String,
      enum: ['Pending', 'Approved', 'Rejected', 'Deferred', 'Modified'],
      default: 'Pending',
      index: true,
    },
    approvedAction: { type: String, default: '' },
    comments: { type: String, default: '' },
    reviewedBy: {
      userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
      email: { type: String, default: null },
      name: { type: String, default: null },
      role: { type: String, default: null },
    },
    reviewedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

hrApprovalSchema.index({ period: 1, employeeKey: 1 }, { unique: true });

module.exports = mongoose.model('HrApproval', hrApprovalSchema);
