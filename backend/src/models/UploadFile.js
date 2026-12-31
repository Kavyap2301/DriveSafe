const mongoose = require('mongoose');

/**
 * Stores original uploaded Excel file bytes separately from UploadHistory
 * so listing upload history stays fast and lightweight.
 */
const uploadFileSchema = new mongoose.Schema(
  {
    uploadId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'UploadHistory',
      required: true,
      unique: true,
      index: true,
    },
    fileName: { type: String, required: true },
    mimeType: {
      type: String,
      default: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    },
    sizeBytes: { type: Number, default: 0 },
    buffer: { type: Buffer, required: true },
  },
  { timestamps: true }
);

module.exports = mongoose.model('UploadFile', uploadFileSchema);
