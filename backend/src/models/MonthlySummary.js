const mongoose = require('mongoose');

const monthlySummarySchema = new mongoose.Schema(
  {
    period: { type: String, required: true, index: true },
    employeeKey: { type: String, required: true, index: true },
    employeeId: { type: String, default: null, trim: true, uppercase: true, index: true },
    name: { type: String, default: 'Unknown Employee', trim: true },
    department: { type: String, default: 'Unassigned', trim: true, index: true },
    vehicle: { type: String, default: '', trim: true },
    violations: { type: Number, required: true, default: 0, min: 0 },
    highestSpeed: { type: Number, default: null },
    speedLimit: { type: Number, default: null },
    avgSpeed: { type: Number, default: null },
    quarterly: { type: Number, default: null },
    observedQuarterly: { type: Number, default: 0 },
    consecutiveMonths: { type: Number, default: 0 },
    missingHistory: { type: Boolean, default: false },
    statuses: {
      type: [String],
      enum: ['counselling', 'warning', 'third', 'quarterly', 'clear', 'missing'],
      default: ['clear'],
    },
    action: { type: String, default: 'No action required' },
    findings: { type: [String], default: [] },
    policyTriggers: { type: [mongoose.Schema.Types.Mixed], default: [] },
    dataIssues: { type: [String], default: [] },
    recordCount: { type: Number, default: 1 },
    uploadId: { type: mongoose.Schema.Types.ObjectId, ref: 'UploadHistory', required: true, index: true },
    sourceRows: { type: [mongoose.Schema.Types.Mixed], default: [] },
  },
  { timestamps: true }
);

monthlySummarySchema.index({ period: 1, employeeKey: 1 }, { unique: true });

module.exports = mongoose.model('MonthlySummary', monthlySummarySchema);
