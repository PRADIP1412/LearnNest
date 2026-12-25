import bcrypt from 'bcryptjs';
import { pathToFileURL } from 'node:url';
import { loadEnvOrExit } from '../src/config/env.js';
import { connectDB, disconnectDB } from '../src/config/db.js';
import { User } from '../src/models/User.js';

export const BCRYPT_ROUNDS = 12;

export async function seedAdmin({ username, password, email, name = 'Administrator' }) {
  const normalizedUsername = String(username || '').trim().toLowerCase();
  const normalizedEmail = String(email || '').trim().toLowerCase();

  if (!normalizedUsername) {
    throw new Error('ADMIN_USERNAME is required to seed the admin account.');
  }
  if (!password || String(password).length < 8) {
    throw new Error('ADMIN_PASSWORD must be at least 8 characters to seed the admin account.');
  }
  if (!normalizedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail) || normalizedEmail.startsWith('<')) {
    throw new Error('ADMIN_EMAIL must be set to a valid email address in server/.env.');
  }

  const existing = await User.findOne({ username: normalizedUsername }).lean();
  if (existing) {
    return { created: false, username: existing.username, id: String(existing._id) };
  }

  const passwordHash = await bcrypt.hash(String(password), BCRYPT_ROUNDS);

  const created = await User.create({
    role: 'admin',
    username: normalizedUsername,
    name,
    email: normalizedEmail,
    status: 'active',
    passwordHash,
    mustChangePassword: true,
    tokenVersion: 0,
    notificationPrefs: { email: true, inApp: true },
  });

  return { created: true, username: created.username, id: String(created._id) };
}

const isDirectRun =
  process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isDirectRun) {
  (async () => {
    const env = loadEnvOrExit();
    try {
      await connectDB(env.MONGODB_URI);
      const result = await seedAdmin({
        username: env.ADMIN_USERNAME,
        password: env.ADMIN_PASSWORD,
        email: env.ADMIN_EMAIL,
      });

      if (result.created) {
        console.log(`[seed:admin] Created admin account "${result.username}" (mustChangePassword=true).`);
      } else {
        console.log(`[seed:admin] Admin account "${result.username}" already exists. Skipping.`);
      }
    } catch (err) {
      console.error('[seed:admin] Failed:', err.message);
      process.exitCode = 1;
    } finally {
      await disconnectDB();
    }
  })();
}
