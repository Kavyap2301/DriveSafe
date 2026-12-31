const express = require('express');
const { body, param } = require('express-validator');
const validate = require('../middleware/validate');
const { requireAuth, requireRole, workspaceAuth } = require('../middleware/auth');
const { ALL_ROLES, ROLES } = require('../config/policy');
const authController = require('../controllers/authController');

const router = express.Router();

router.post(
  '/register',
  workspaceAuth,
  [
    body('name').trim().isLength({ min: 2, max: 120 }).withMessage('Name must be between 2 and 120 characters.'),
    body('email').trim().isEmail().withMessage('Please provide a valid email address.'),
    body('password').isLength({ min: 8 }).withMessage('Password must be at least 8 characters long.'),
    body('role').optional().isIn(ALL_ROLES).withMessage(`Role must be one of: ${ALL_ROLES.join(', ')}.`),
    body('department').optional().trim().isLength({ max: 100 }),
  ],
  validate,
  authController.register
);

router.post(
  '/login',
  [
    body('email').trim().isEmail().withMessage('Please provide a valid email address.'),
    body('password').notEmpty().withMessage('Password is required.'),
  ],
  validate,
  authController.login
);

router.post('/logout', workspaceAuth, authController.logout);
router.get('/me', requireAuth, authController.me);
router.get('/users', requireAuth, requireRole(ROLES.ADMIN), authController.listUsers);

router.patch(
  '/users/:id',
  requireAuth,
  requireRole(ROLES.ADMIN),
  [
    param('id').isMongoId().withMessage('Invalid user ID.'),
    body('role').optional().isIn(ALL_ROLES).withMessage(`Role must be one of: ${ALL_ROLES.join(', ')}.`),
    body('isActive').optional().isBoolean(),
  ],
  validate,
  authController.updateUserRole
);

module.exports = router;
