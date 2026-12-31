const mongoose = require('mongoose');

const employeeSchema = new mongoose.Schema(
  {
    employeeId: { type: String, required: true, unique: true, trim: true, uppercase: true, index: true },
    name: { type: String, default: 'Unknown Employee', trim: true, index: true },
    department: { type: String, default: 'Unassigned', trim: true, index: true },
    vehicleNumber: { type: String, default: '', trim: true },
    vehicleNumbers: { type: [String], default: [] },
    firstSeenPeriod: { type: String, default: null },
    lastSeenPeriod: { type: String, default: null },
    totalHistoricalViolations: { type: Number, default: 0 },
    highestRecordedSpeed: { type: Number, default: null },
    notes: { type: String, default: '' },
  },
  { timestamps: true }
);

module.exports = mongoose.model('Employee', employeeSchema);
