const User = require('../models/User');
const { ROLES } = require('../config/policy');
const ApiError = require('../utils/ApiError');
const asyncHandler = require('../utils/asyncHandler');
const { signToken, setAuthCookie, clearAuthCookie, getActor } = require('../middleware/auth');
const { recordAudit } = require('../services/auditService');

const register = asyncHandler(async (req, res) => {
  const { name, email, password, role, department } = req.body;
  const normalizedEmail = String(email).trim().toLowerCase();

  const existing = await User.findOne({ email: normalizedEmail });
  if (existing) {
    throw ApiError.conflict('An account with this email already exists.');
  }

  // First user ever created can be Admin; subsequent public registrations default to Safety
  // unless an Admin is creating the account.
  const userCount = await User.countDocuments({});
  let assignedRole = ROLES.SAFETY;
  if (userCount === 0) {
    assignedRole = ROLES.ADMIN;
  } else if (req.user && req.user.role === ROLES.ADMIN && role) {
    assignedRole = role;
  } else if (role && role !== ROLES.SAFETY) {
    throw ApiError.forbidden('Only an Admin can assign elevated roles (Admin, HR, Security).');
  }

  const passwordHash = await User.hashPassword(password);
  const user = await User.create({
    name: String(name).trim(),
    email: normalizedEmail,
    passwordHash,
    role: assignedRole,
    department: String(department || '').trim(),
  });

  const token = signToken(user);
  setAuthCookie(res, token);

  await recordAudit({
    action: 'USER_REGISTERED',
    entityType: 'User',
    entityId: user._id,
    actor: { userId: user._id, email: user.email, name: user.name, role: user.role },
    summary: `Registered user ${user.email} with role ${user.role}.`,
    req,
  });

  res.status(201).json({
    success: true,
    token,
    user: user.toSafeJSON(),
  });
});

const login = asyncHandler(async (req, res) => {
  const { email, password } = req.body;
  const normalizedEmail = String(email).trim().toLowerCase();

  const user = await User.findOne({ email: normalizedEmail }).select('+passwordHash');
  if (!user || !user.isActive) {
    throw ApiError.unauthorized('Invalid email or password.');
  }

  const valid = await user.comparePassword(password);
  if (!valid) {
    throw ApiError.unauthorized('Invalid email or password.');
  }

  user.lastLoginAt = new Date();
  await user.save();

  const token = signToken(user);
  setAuthCookie(res, token);

  await recordAudit({
    action: 'USER_LOGIN',
    entityType: 'User',
    entityId: user._id,
    actor: { userId: user._id, email: user.email, name: user.name, role: user.role },
    summary: `User ${user.email} (${user.role}) signed in.`,
    req,
  });

  res.json({
    success: true,
    token,
    user: user.toSafeJSON(),
  });
});

const logout = asyncHandler(async (req, res) => {
  clearAuthCookie(res);
  if (req.user) {
    await recordAudit({
      action: 'USER_LOGOUT',
      entityType: 'User',
      entityId: req.user._id,
      actor: getActor(req),
      summary: `User ${req.user.email} signed out.`,
      req,
    });
  }
  res.json({ success: true, message: 'Signed out successfully.' });
});

const me = asyncHandler(async (req, res) => {
  res.json({ success: true, user: req.user.toSafeJSON() });
});

const listUsers = asyncHandler(async (req, res) => {
  const users = await User.find({}).sort({ createdAt: -1 });
  res.json({
    success: true,
    count: users.length,
    users: users.map((u) => u.toSafeJSON()),
  });
});

const updateUserRole = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const { role, isActive } = req.body;
  const user = await User.findById(id);
  if (!user) throw ApiError.notFound('User not found.');
  if (role) user.role = role;
  if (typeof isActive === 'boolean') user.isActive = isActive;
  await user.save();
  res.json({ success: true, user: user.toSafeJSON() });
});

module.exports = { register, login, logout, me, listUsers, updateUserRole };
