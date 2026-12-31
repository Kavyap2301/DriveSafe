const mongoose = require('mongoose');

const uploadHistorySchema = new mongoose.Schema(
  {
    fileName: { type: String, required: true, trim: true },
    fileHash: { type: String, required: true, index: true },
    fileSizeBytes: { type: Number, default: 0 },
    period: { type: String, required: true, index: true }, // Primary YYYY-MM
    periodsCovered: { type: [String], default: [] },
    format: { type: String, enum: ['transaction', 'monthly-summary'], required: true },
    status: { type: String, enum: ['Merged', 'Replaced', 'Superseded', 'Deleted'], default: 'Merged' },
    employeesCount: { type: Number, default: 0 },
    totalViolations: { type: Number, default: 0 },
    rawRowCount: { type: Number, default: 0 },
    validRowCount: { type: Number, default: 0 },
    emptyRowsRemoved: { type: Number, default: 0 },
    missingIdCount: { type: Number, default: 0 },
    invalidRowCount: { type: Number, default: 0 },
    duplicateRowCount: { type: Number, default: 0 },
    columnMapping: { type: mongoose.Schema.Types.Mixed, default: {} },
    detectedHeaders: { type: [String], default: [] },
    uploadedBy: {
      userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
      email: { type: String, default: 'workspace' },
      name: { type: String, default: 'Safety Team Workspace' },
      role: { type: String, default: 'Safety' },
    },
    reportId: { type: mongoose.Schema.Types.ObjectId, ref: 'AnalysisReport', default: null },
    notes: { type: String, default: '' },
  },
  { timestamps: true }
);

uploadHistorySchema.index({ period: 1, fileHash: 1, status: 1 });

module.exports = mongoose.model('UploadHistory', uploadHistorySchema);
