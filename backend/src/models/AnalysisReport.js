const mongoose = require('mongoose');

const analysisReportSchema = new mongoose.Schema(
  {
    file: { type: String, required: true },
    period: { type: String, required: true, index: true },
    maintainMaster: { type: Boolean, default: false, index: true },
    mode: { type: String, enum: ['historical', 'current-only'], required: true },
    format: { type: String, enum: ['transaction', 'monthly-summary'], required: true },
    uploadId: { type: mongoose.Schema.Types.ObjectId, ref: 'UploadHistory', default: null },
    detectedHeaders: { type: [String], default: [] },
    columnMapping: { type: mongoose.Schema.Types.Mixed, default: {} },
    // Matches exact frontend Report shape
    records: { type: [mongoose.Schema.Types.Mixed], default: [] },
    trends: { type: [mongoose.Schema.Types.Mixed], default: undefined },
    master: { type: mongoose.Schema.Types.Mixed, default: undefined },
    // Rich analytics metadata
    summary: { type: mongoose.Schema.Types.Mixed, default: {} },
    departments: { type: [mongoose.Schema.Types.Mixed], default: [] },
    repeatOffenders: { type: [mongoose.Schema.Types.Mixed], default: [] },
    highestRecordedSpeed: { type: mongoose.Schema.Types.Mixed, default: null },
    dataQuality: { type: mongoose.Schema.Types.Mixed, default: {} },
    // Preserved original rows for Highlighted Excel export (both modes)
    originalRows: { type: [mongoose.Schema.Types.Mixed], default: [] },
    createdBy: {
      userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
      email: { type: String, default: 'workspace' },
      name: { type: String, default: 'Safety Team Workspace' },
      role: { type: String, default: 'Safety' },
    },
    // Only set for NO mode ("current-only") so ephemeral reports auto-expire
    expiresAt: { type: Date, default: null },
  },
  { timestamps: true }
);

// MongoDB TTL index: expires documents ONLY when expiresAt is a non-null Date
analysisReportSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0, partialFilterExpression: { expiresAt: { $type: 'date' } } });

module.exports = mongoose.model('AnalysisReport', analysisReportSchema);
