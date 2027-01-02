/**
 * Central deny-by-default allowlist for the `accountant` role.
 * Checked inside `auth` middleware after JWT/status/tokenVersion verification.
 * Any authenticated request NOT matching an entry below — including ANY future
 * route ever mounted — immediately fails with 403 FORBIDDEN.
 */
const OID = '[0-9a-fA-F]{24}';

export const ACCOUNTANT_ALLOWED_ROUTES = Object.freeze([
  // Account & profile (own only)
  { method: 'POST', pattern: /^\/api\/v1\/auth\/change-password$/ },
  { method: 'POST', pattern: /^\/api\/v1\/auth\/logout-all$/ },
  { method: 'GET', pattern: /^\/api\/v1\/me$/ },
  { method: 'PATCH', pattern: /^\/api\/v1\/me$/ },
  // Service restricts accountant strictly to purpose: 'avatar'
  { method: 'POST', pattern: /^\/api\/v1\/uploads\/sign$/ },

  // Own notifications only
  { method: 'GET', pattern: /^\/api\/v1\/notifications$/ },
  { method: 'GET', pattern: /^\/api\/v1\/notifications\/unread-count$/ },
  { method: 'POST', pattern: /^\/api\/v1\/notifications\/read-all$/ },
  { method: 'POST', pattern: new RegExp(`^/api/v1/notifications/${OID}/read$`) },

  // Dedicated accountant dashboard (fee & salary summary counts only)
  { method: 'GET', pattern: /^\/api\/v1\/dashboard$/ },

  // Allowed fee operations (view plans/invoices/defaulters/reports, generate invoices,
  // record offline payments, send reminders, download receipts + minimal pickers)
  { method: 'GET', pattern: /^\/api\/v1\/fee-plans$/ },
  { method: 'GET', pattern: /^\/api\/v1\/invoices$/ },
  { method: 'GET', pattern: /^\/api\/v1\/invoices\/defaulters$/ },
  { method: 'GET', pattern: /^\/api\/v1\/invoices\/not-billed$/ },
  { method: 'POST', pattern: /^\/api\/v1\/invoices\/generate$/ },
  { method: 'GET', pattern: /^\/api\/v1\/payments$/ },
  { method: 'POST', pattern: /^\/api\/v1\/payments\/offline\/preview$/ },
  { method: 'POST', pattern: /^\/api\/v1\/payments\/offline$/ },
  { method: 'GET', pattern: new RegExp(`^/api/v1/payments/${OID}/receipt$`) },
  { method: 'POST', pattern: /^\/api\/v1\/fees\/reminders$/ },
  { method: 'GET', pattern: /^\/api\/v1\/fees\/students$/ },
  { method: 'GET', pattern: /^\/api\/v1\/fees\/batches$/ },
  { method: 'GET', pattern: /^\/api\/v1\/reports\/fees$/ },

  // Salary records management (admin & accountant)
  { method: 'GET', pattern: /^\/api\/v1\/salaries\/teachers$/ },
  { method: 'GET', pattern: /^\/api\/v1\/salaries$/ },
  { method: 'GET', pattern: /^\/api\/v1\/salaries\/export$/ },
  { method: 'POST', pattern: /^\/api\/v1\/salaries$/ },
  { method: 'GET', pattern: new RegExp(`^/api/v1/salaries/${OID}$`) },
  { method: 'PATCH', pattern: new RegExp(`^/api/v1/salaries/${OID}$`) },
  { method: 'DELETE', pattern: new RegExp(`^/api/v1/salaries/${OID}$`) },
  { method: 'POST', pattern: new RegExp(`^/api/v1/salaries/${OID}/pay$`) },
  { method: 'POST', pattern: new RegExp(`^/api/v1/salaries/${OID}/reverse$`) },
  { method: 'GET', pattern: new RegExp(`^/api/v1/salaries/${OID}/slip$`) },
]);

export function normalizeRequestPath(originalUrl = '') {
  const withoutQuery = String(originalUrl).split('?')[0];
  if (withoutQuery.length > 1 && withoutQuery.endsWith('/')) {
    return withoutQuery.slice(0, -1);
  }
  return withoutQuery;
}

export function isAccountantRouteAllowed(method, originalUrl) {
  const m = String(method || '').toUpperCase();
  const p = normalizeRequestPath(originalUrl);
  return ACCOUNTANT_ALLOWED_ROUTES.some((entry) => entry.method === m && entry.pattern.test(p));
}
