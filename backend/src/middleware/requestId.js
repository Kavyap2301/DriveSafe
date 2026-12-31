const crypto = require('crypto');

function requestId(req, res, next) {
  const id = req.headers['x-request-id'] || crypto.randomUUID();
  req.requestId = String(id);
  res.setHeader('X-Request-Id', req.requestId);
  next();
}

module.exports = requestId;
