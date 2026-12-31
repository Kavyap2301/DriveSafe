const AuditLog = require('../models/AuditLog');
const asyncHandler = require('../utils/asyncHandler');
const { isValidPeriod } = require('../utils/period');

/**
 * GET /api/audit-logs?action=...&period=YYYY-MM&page=1&limit=50
 */
const listAuditLogs = asyncHandler(async (req, res) => {
  const { action, period, entityType } = req.query;
  const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
  const limit = Math.min(200, Math.max(1, Number.parseInt(req.query.limit, 10) || 50));

  const filter = {};
  if (action) filter.action = action;
  if (entityType) filter.entityType = entityType;
  if (period && isValidPeriod(period)) filter.period = period;

  const [logs, total] = await Promise.all([
    AuditLog.find(filter)
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
    AuditLog.countDocuments(filter),
  ]);

  res.json({
    success: true,
    page,
    limit,
    total,
    logs,
  });
});

module.exports = { listAuditLogs };
