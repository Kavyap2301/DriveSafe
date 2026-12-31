const jwt = require('jsonwebtoken');
const env = require('../config/env');
const User = require('../models/User');
const ApiError = require('../utils/ApiError');

function extractToken(req) {
  const authHeader = req.headers.authorization || '';
  if (authHeader.startsWith('Bearer ')) {
    return authHeader.slice(7).trim();
  }
  if (req.cookies && req.cookies[env.cookieName]) {
    return req.cookies[env.cookieName];
  }
  return null;
}

function getActor(req) {
  if (req.user) {
    return {
      userId: req.user._id,
      email: req.user.email,
      name: req.user.name,
      role: req.user.role,
    };
  }
  return {
    userId: null,
    email: 'workspace',
    name: 'Safety Team Workspace',
    role: 'Safety',
  };
}

function signToken(user) {
  return jwt.sign(
    { sub: String(user._id), role: user.role, email: user.email, name: user.name },
    env.jwtSecret,
    { expiresIn: env.jwtExpiresIn }
  );
}

function setAuthCookie(res, token) {
  res.cookie(env.cookieName, token, {
    httpOnly: true,
    secure: env.cookieSecure,
    sameSite: env.cookieSameSite,
    maxAge: 8 * 60 * 60 * 1000, // 8h
    path: '/',
  });
}

function clearAuthCookie(res) {
  res.clearCookie(env.cookieName, {
    httpOnly: true,
    secure: env.cookieSecure,
    sameSite: env.cookieSameSite,
    path: '/',
  });
}

async function resolveUser(req) {
  const token = extractToken(req);
  if (!token) return null;
  const decoded = jwt.verify(token, env.jwtSecret);
  const user = await User.findById(decoded.sub);
  if (!user || !user.isActive) {
    throw ApiError.unauthorized('Your account is inactive or no longer exists.');
  }
  return user;
}

/** Strict authentication middleware */
async function requireAuth(req, res, next) {
  try {
    const user = await resolveUser(req);
    if (!user) {
      return next(ApiError.unauthorized('Authentication required. Please sign in with your account.'));
    }
    req.user = user;
    return next();
  } catch (err) {
    if (err.name === 'TokenExpiredError') {
      return next(ApiError.unauthorized('Your session has expired. Please sign in again.'));
    }
    if (err.name === 'JsonWebTokenError') {
      return next(ApiError.unauthorized('Invalid authentication token.'));
    }
    return next(err);
  }
}

/**
 * Compatible auth middleware for endpoints called by the existing DriveSafe Pro UI
 * (which has no built-in login form). Strictly validates JWT if provided, and falls back
 * to anonymous workspace only when ALLOW_PUBLIC_FRONTEND_ANALYSIS=true.
 */
async function workspaceAuth(req, res, next) {
  try {
    const token = extractToken(req);
    if (token) {
      const user = await resolveUser(req);
      req.user = user;
      return next();
    }
    if (env.allowPublicFrontendAnalysis) {
      req.user = null;
      return next();
    }
    return next(ApiError.unauthorized('Authentication required.'));
  } catch (err) {
    if (err.name === 'TokenExpiredError' || err.name === 'JsonWebTokenError') {
      return next(ApiError.unauthorized('Invalid or expired authentication token.'));
    }
    return next(err);
  }
}

/** Role-based access control middleware */
function requireRole(...allowedRoles) {
  return (req, res, next) => {
    if (!req.user) {
      return next(ApiError.unauthorized('Authentication required for this action.'));
    }
    if (!allowedRoles.includes(req.user.role)) {
      return next(
        ApiError.forbidden(
          `Access denied. Requires one of the following roles: ${allowedRoles.join(', ')}.`
        )
      );
    }
    return next();
  };
}

/**
 * Role check for workspaceAuth routes: allows unauthenticated frontend workspace
 * only when ALLOW_PUBLIC_FRONTEND_ANALYSIS=true; otherwise enforces allowed roles.
 */
function requireWorkspaceOrRole(...allowedRoles) {
  return (req, res, next) => {
    if (req.user) {
      if (!allowedRoles.includes(req.user.role)) {
        return next(
          ApiError.forbidden(
            `Access denied. Requires one of the following roles: ${allowedRoles.join(', ')}.`
          )
        );
      }
      return next();
    }
    if (env.allowPublicFrontendAnalysis) {
      return next();
    }
    return next(ApiError.unauthorized('Authentication required.'));
  };
}

module.exports = {
  extractToken,
  getActor,
  signToken,
  setAuthCookie,
  clearAuthCookie,
  requireAuth,
  workspaceAuth,
  requireRole,
  requireWorkspaceOrRole,
};
