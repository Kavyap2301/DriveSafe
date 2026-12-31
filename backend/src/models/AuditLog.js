const mongoose = require('mongoose');

const auditLogSchema = new mongoose.Schema(
  {
    action: {
      type: String,
      required: true,
      index: true,
      enum: [
        'USER_REGISTERED',
        'USER_LOGIN',
        'USER_LOGOUT',
        'EXCEL_UPLOAD',
        'EXCEL_DUPLICATE_BLOCKED',
        'EXCEL_REPLACED',
        'EXCEL_DELETED',
        'ANALYSIS_RUN',
        'EMPLOYEE_CORRECTED',
        'HR_APPROVAL_UPDATED',
        'REPORT_DOWNLOADED',
        'MASTER_DOWNLOADED',
        'AI_QUERY',
      ],
    },
    entityType: { type: String, default: 'System', index: true },
    entityId: { type: String, default: null },
    period: { type: String, default: null, index: true },
    actor: {
      userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
      email: { type: String, default: 'workspace' },
      name: { type: String, default: 'Safety Team Workspace' },
      role: { type: String, default: 'Safety' },
    },
    summary: { type: String, required: true },
    details: { type: mongoose.Schema.Types.Mixed, default: {} },
    ipAddress: { type: String, default: '' },
    userAgent: { type: String, default: '' },
    requestId: { type: String, default: '' },
  },
  { timestamps: true }
);

auditLogSchema.index({ createdAt: -1 });

module.exports = mongoose.model('AuditLog', auditLogSchema);
