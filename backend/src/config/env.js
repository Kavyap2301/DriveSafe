const path = require('path');
const dotenv = require('dotenv');

dotenv.config({ path: path.resolve(__dirname, '../../.env') });

function parseBool(value, fallback = false) {
  if (value === undefined || value === null || value === '') return fallback;
  return ['true', '1', 'yes', 'on'].includes(String(value).trim().toLowerCase());
}

function parseIntSafe(value, fallback) {
  const n = Number.parseInt(value, 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

const nodeEnv = process.env.NODE_ENV || 'development';
const corsOrigins = (process.env.CORS_ORIGIN || 'http://localhost:8443,http://127.0.0.1:8443,http://localhost:5173,http://127.0.0.1:5173')
  .split(',')
  .map((o) => o.trim())
  .filter(Boolean);

const env = {
  nodeEnv,
  isProd: nodeEnv === 'production',
  isTest: nodeEnv === 'test',
  port: parseIntSafe(process.env.PORT, 5000),
  host: process.env.HOST || '0.0.0.0',
  mongoUri: process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/drivesafe_pro',
  jwtSecret: process.env.JWT_SECRET || (nodeEnv === 'production' ? '' : 'dev-only-insecure-secret-change-in-env-min-32-chars'),
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '8h',
  cookieName: process.env.COOKIE_NAME || 'drivesafe_token',
  cookieSecure: parseBool(process.env.COOKIE_SECURE, nodeEnv === 'production'),
  cookieSameSite: process.env.COOKIE_SAME_SITE || 'lax',
  bcryptSaltRounds: parseIntSafe(process.env.BCRYPT_SALT_ROUNDS, 10),
  corsOrigins,
  allowPublicFrontendAnalysis: parseBool(process.env.ALLOW_PUBLIC_FRONTEND_ANALYSIS, true),
  maxFileSizeBytes: parseIntSafe(process.env.MAX_FILE_SIZE_MB, 20) * 1024 * 1024,
  ephemeralReportTtlHours: parseIntSafe(process.env.EPHEMERAL_REPORT_TTL_HOURS, 4),
  aiProvider: (process.env.AI_PROVIDER || 'auto').trim().toLowerCase(),
  geminiApiKey: (process.env.GEMINI_API_KEY || '').trim(),
  geminiModel: (process.env.GEMINI_MODEL || 'gemini-2.0-flash').trim(),
  openaiApiKey: (process.env.OPENAI_API_KEY || '').trim(),
  openaiModel: (process.env.OPENAI_MODEL || 'gpt-4o-mini').trim(),
};

if (env.isProd && (!env.jwtSecret || env.jwtSecret.length < 32)) {
  throw new Error('JWT_SECRET must be set to a strong string (at least 32 characters) in production.');
}

module.exports = env;
