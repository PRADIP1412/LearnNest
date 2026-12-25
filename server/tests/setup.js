import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertSafeTestMongoUri } from '../src/config/testDb.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

dotenv.config({ path: path.resolve(__dirname, '../.env') });

const safeTestUri = assertSafeTestMongoUri({
  testUri: process.env.MONGODB_URI_TEST,
  appUri: process.env.MONGODB_URI,
});

// Ensure all test code sees only the isolated test database URI.
process.env.NODE_ENV = 'test';
process.env.MONGODB_URI = safeTestUri;
