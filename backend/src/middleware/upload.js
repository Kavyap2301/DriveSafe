const path = require('path');
const multer = require('multer');
const env = require('../config/env');
const ApiError = require('../utils/ApiError');

const ALLOWED_EXTENSIONS = new Set(['.xlsx', '.xls']);
const ALLOWED_MIME_TYPES = new Set([
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-excel',
  'application/octet-stream', // Some browsers/tools send generic binary type
  'application/x-excel',
  'application/x-msexcel',
]);

const storage = multer.memoryStorage();

function fileFilter(req, file, cb) {
  const ext = path.extname(file.originalname || '').toLowerCase();
  if (!ALLOWED_EXTENSIONS.has(ext)) {
    return cb(ApiError.badRequest('Only Excel workbooks ending in .xlsx or .xls are supported.'));
  }
  if (file.mimetype && !ALLOWED_MIME_TYPES.has(file.mimetype)) {
    // Allow if extension is valid and mime is Excel-like
    if (!file.mimetype.toLowerCase().includes('excel') && !file.mimetype.toLowerCase().includes('spreadsheet')) {
      return cb(ApiError.badRequest(`Unsupported file MIME type: ${file.mimetype}. Upload a valid .xlsx or .xls workbook.`));
    }
  }
  return cb(null, true);
}

const uploadExcel = multer({
  storage,
  fileFilter,
  limits: {
    fileSize: env.maxFileSizeBytes,
    files: 1,
  },
}).single('file');

const uploadMultiExcel = multer({
  storage,
  fileFilter,
  limits: {
    fileSize: env.maxFileSizeBytes,
    files: 12,
  },
}).array('files', 12);

function handleExcelUpload(req, res, next) {
  uploadExcel(req, res, (err) => {
    if (err) {
      if (err instanceof multer.MulterError) {
        if (err.code === 'LIMIT_FILE_SIZE') {
          const mb = Math.round(env.maxFileSizeBytes / (1024 * 1024));
          return next(ApiError.badRequest(`Excel file exceeds the maximum allowed size of ${mb} MB.`));
        }
        return next(ApiError.badRequest(`File upload error: ${err.message}`));
      }
      return next(err);
    }
    return next();
  });
}

function handleMultiExcelUpload(req, res, next) {
  uploadMultiExcel(req, res, (err) => {
    if (err) {
      if (err instanceof multer.MulterError) {
        if (err.code === 'LIMIT_FILE_SIZE') {
          const mb = Math.round(env.maxFileSizeBytes / (1024 * 1024));
          return next(ApiError.badRequest(`One of the Excel files exceeds the maximum allowed size of ${mb} MB.`));
        }
        if (err.code === 'LIMIT_FILE_COUNT') {
          return next(ApiError.badRequest('You can upload up to 12 Excel files at once.'));
        }
        return next(ApiError.badRequest(`File upload error: ${err.message}`));
      }
      return next(err);
    }
    return next();
  });
}

module.exports = { handleExcelUpload, handleMultiExcelUpload };
