/**
 * Parses a MongoDB connection URI into a normalized { hosts, dbName } identifier
 * without exposing credentials.
 */
export function parseMongoTarget(uri) {
  if (!uri || typeof uri !== 'string') {
    throw new Error('MongoDB URI must be a non-empty string');
  }

  const trimmed = uri.trim();
  const match = trimmed.match(/^mongodb(?:\+srv)?:\/\/(?:[^@/?#]+@)?([^/?#]+)(?:\/([^?#]*))?/i);
  if (!match) {
    throw new Error('Invalid MongoDB URI format');
  }

  const hosts = match[1]
    .split(',')
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean)
    .sort()
    .join(',');

  const rawDbPath = decodeURIComponent((match[2] || '').trim());
  if (rawDbPath.startsWith('/')) {
    throw new Error('MongoDB URI contains a double slash before the database name.');
  }
  const dbName = rawDbPath.toLowerCase();

  return { hosts, dbName };
}

/**
 * Refuses to run tests unless MONGODB_URI_TEST is defined, includes a database name,
 * and points to a different database than MONGODB_URI.
 */
export function assertSafeTestMongoUri({ testUri, appUri } = {}) {
  if (!testUri || !String(testUri).trim()) {
    throw new Error(
      'MONGODB_URI_TEST is required to run tests. Refusing to fall back to MONGODB_URI.'
    );
  }

  const testTarget = parseMongoTarget(testUri);
  if (!testTarget.dbName) {
    throw new Error(
      'MONGODB_URI_TEST must explicitly specify a database name (for example /learnnest_test).'
    );
  }

  if (appUri && String(appUri).trim()) {
    const appTarget = parseMongoTarget(appUri);
    const sameDatabase =
      testTarget.hosts === appTarget.hosts && testTarget.dbName === appTarget.dbName;

    if (String(testUri).trim() === String(appUri).trim() || sameDatabase) {
      throw new Error(
        `Refusing to run tests: MONGODB_URI_TEST points to the same database ("${testTarget.dbName}") as MONGODB_URI.`
      );
    }
  }

  return String(testUri).trim();
}
