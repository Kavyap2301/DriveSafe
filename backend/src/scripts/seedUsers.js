/**
 * Optional CLI script to seed initial Role-Based users from .env credentials.
 * Does NOT insert any dummy production violation/employee data.
 *
 * Usage:
 *   Set SEED_ADMIN_PASSWORD (and optional HR/Safety/Security passwords) in .env
 *   Run: npm run seed:users
 */
const env = require('../config/env');
const { connectDB, disconnectDB } = require('../config/db');
const { ROLES } = require('../config/policy');
const User = require('../models/User');

async function seedUsers() {
  await connectDB();

  const definitions = [
    { role: ROLES.ADMIN, name: 'System Admin', email: process.env.SEED_ADMIN_EMAIL || 'admin@drivesafe.local', password: process.env.SEED_ADMIN_PASSWORD },
    { role: ROLES.HR, name: 'HR Compliance Lead', email: process.env.SEED_HR_EMAIL || 'hr@drivesafe.local', password: process.env.SEED_HR_PASSWORD },
    { role: ROLES.SAFETY, name: 'Safety Officer', email: process.env.SEED_SAFETY_EMAIL || 'safety@drivesafe.local', password: process.env.SEED_SAFETY_PASSWORD },
    { role: ROLES.SECURITY, name: 'Security Supervisor', email: process.env.SEED_SECURITY_EMAIL || 'security@drivesafe.local', password: process.env.SEED_SECURITY_PASSWORD },
  ];

  let seeded = 0;
  for (const def of definitions) {
    if (!def.password || def.password.length < 8) {
      console.log(`Skipping ${def.role} (${def.email}): password not set or shorter than 8 characters.`);
      continue;
    }
    const existing = await User.findOne({ email: def.email.toLowerCase() });
    if (existing) {
      console.log(`Already exists: ${def.role} (${def.email})`);
      continue;
    }
    const passwordHash = await User.hashPassword(def.password);
    await User.create({
      name: def.name,
      email: def.email.toLowerCase(),
      passwordHash,
      role: def.role,
    });
    console.log(`Created ${def.role}: ${def.email}`);
    seeded += 1;
  }

  console.log(`Seed complete. Created ${seeded} user(s). MongoDB: ${env.mongoUri}`);
  await disconnectDB();
}

seedUsers().catch((err) => {
  console.error('Seed failed:', err.message);
  process.exit(1);
});
