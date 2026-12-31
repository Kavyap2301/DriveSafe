const { validationResult } = require('express-validator');
const ApiError = require('../utils/ApiError');

function validate(req, res, next) {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    const formatted = errors.array().map((e) => ({
      field: e.path || e.param,
      message: e.msg,
    }));
    return next(
      ApiError.badRequest(
        formatted[0]?.message || 'Invalid request data.',
        formatted
      )
    );
  }
  return next();
}

module.exports = validate;
