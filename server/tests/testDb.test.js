import { describe, it, expect } from 'vitest';
import { assertSafeTestMongoUri, parseMongoTarget } from '../src/config/testDb.js';

const MAIN_URI =
  'mongodb+srv://user:secretpass@cluster0.example.mongodb.net/learnnest?retryWrites=true&w=majority';
const TEST_URI =
  'mongodb+srv://user:secretpass@cluster0.example.mongodb.net/learnnest_test?retryWrites=true&w=majority';

describe('test database safety guard', () => {
  it('parses normalized host and db name without exposing credentials', () => {
    expect(parseMongoTarget(TEST_URI)).toEqual({
      hosts: 'cluster0.example.mongodb.net',
      dbName: 'learnnest_test',
    });
  });

  it('refuses to run when MONGODB_URI_TEST is missing or blank', () => {
    expect(() => assertSafeTestMongoUri({ testUri: '', appUri: MAIN_URI })).toThrow(
      /MONGODB_URI_TEST is required/
    );
    expect(() => assertSafeTestMongoUri({ testUri: undefined, appUri: MAIN_URI })).toThrow(
      /MONGODB_URI_TEST is required/
    );
  });

  it('refuses to run when MONGODB_URI_TEST omits database name', () => {
    expect(() =>
      assertSafeTestMongoUri({
        testUri: 'mongodb+srv://user:secretpass@cluster0.example.mongodb.net/?retryWrites=true',
        appUri: MAIN_URI,
      })
    ).toThrow(/database name/);
  });

  it('refuses to run when MONGODB_URI_TEST matches MONGODB_URI (exact, query diff, or casing)', () => {
    expect(() =>
      assertSafeTestMongoUri({ testUri: MAIN_URI, appUri: MAIN_URI })
    ).toThrow(/same database/);

    const sameDbDifferentQuery =
      'mongodb+srv://user:secretpass@CLUSTER0.example.mongodb.net/LearnNest?w=majority';
    let caughtError = '';
    try {
      assertSafeTestMongoUri({ testUri: sameDbDifferentQuery, appUri: MAIN_URI });
    } catch (err) {
      caughtError = err.message;
    }
    expect(caughtError).toMatch(/same database/);
    expect(caughtError).not.toContain('secretpass');
  });

  it('accepts a separate test database on the same cluster', () => {
    expect(assertSafeTestMongoUri({ testUri: TEST_URI, appUri: MAIN_URI })).toBe(TEST_URI);
  });

  it('binds process.env.MONGODB_URI to MONGODB_URI_TEST during test runs', () => {
    expect(process.env.MONGODB_URI_TEST).toBeTruthy();
    expect(process.env.MONGODB_URI).toBe(process.env.MONGODB_URI_TEST);
    expect(process.env.NODE_ENV).toBe('test');
  });
});
