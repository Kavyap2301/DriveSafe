const mongoose = require('mongoose');

const violationRecordSchema = new mongoose.Schema(
  {
    uploadId: { type: mongoose.Schema.Types.ObjectId, ref: 'UploadHistory', required: true, index: true },
    period: { type: String, required: true, index: true },
    employeeKey: { type: String, required: true, index: true },
    employeeId: { type: String, default: null, trim: true, uppercase: true, index: true },
    employeeName: { type: String, default: 'Unknown Employee', trim: true },
    department: { type: String, default: 'Unassigned', trim: true, index: true },
    vehicleNumber: { type: String, default: '', trim: true },
    violationDate: { type: String, default: '' }, // YYYY-MM-DD or raw string
    violationTime: { type: String, default: '' },
    recordedSpeed: { type: Number, default: null },
    speedLimit: { type: Number, default: null },
    violationCount: { type: Number, default: 1, min: 0 },
    sourceRowNumber: { type: Number, default: null },
    originalRow: { type: mongoose.Schema.Types.Mixed, default: {} },
    isDuplicate: { type: Boolean, default: false },
    duplicateOfRow: { type: Number, default: null },
    dataIssues: { type: [String], default: [] },
    dedupeKey: { type: String, default: '', index: true },
  },
  { timestamps: true }
);

violationRecordSchema.index({ period: 1, employeeId: 1 });

module.exports = mongoose.model('ViolationRecord', violationRecordSchema);
