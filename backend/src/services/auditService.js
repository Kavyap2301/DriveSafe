const AuditLog = require('../models/AuditLog');

async function recordAudit({
  action,
  entityType = 'System',
  entityId = null,
  period = null,
  actor = null,
  summary,
  details = {},
  req = null,
}) {
  try {
    await AuditLog.create({
      action,
      entityType,
      entityId: entityId ? String(entityId) : null,
      period: period || null,
      actor: actor || {
        userId: req?.user?._id || null,
        email: req?.user?.email || 'workspace',
        name: req?.user?.name || 'Safety Team Workspace',
        role: req?.user?.role || 'Safety',
      },
      summary,
      details,
      ipAddress: req?.ip || req?.socket?.remoteAddress || '',
      userAgent: req?.headers?.['user-agent'] || '',
      requestId: req?.requestId || '',
    });
  } catch (err) {
    // Audit failure must never crash the primary business operation,
    // but we log it clearly for operators.
    console.error('AuditLog write failed:', err.message);
  }
}

module.exports = { recordAudit };
