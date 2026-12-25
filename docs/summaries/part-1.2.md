# Part 1.2 Summary — Authentication, Roles and Dashboard Layouts

## 1. Features done (IDs)
- **A1** — Single login with role-based layouts and placeholder dashboards (`admin`, `teacher`, `student`, `parent`).
- **A3** — First-login forced password change (`mustChangePassword`), change password, and forgot/reset password by email (Brevo HTTPS API).
- **A4** — Logout from all devices (`tokenVersion` increment).
- **A5** — Profile page (`GET/PATCH /me`) with signed Cloudinary avatar upload, Cloudinary Admin API verification, and old avatar deletion.

## 2. Files added or changed
### Root
- `package.json` — added `"seed:admin"` convenience script.

### Server (`server/`)
- `package.json`, `package-lock.json` — added `bcryptjs`, `jsonwebtoken`, and `"seed:admin"` script.
- `.env.example` (and local gitignored `.env`) — added `ADMIN_EMAIL=<SET_ADMIN_EMAIL>` placeholder.
- `src/config/env.js` — added optional `ADMIN_EMAIL`.
- `src/models/User.js` — exact `users` schema from Database Design v2.2 (with `file`, `studentProfile`, `teacherProfile`, `notificationPrefs`, `select: false` on `passwordHash`/`resetTokenHash`/`resetExpiry`, all 5 specified indexes; `email` intentionally NOT unique).
- `src/utils/email.js` — reusable Brevo HTTPS API sender (`fetch`, never SMTP); skips network in `NODE_ENV=test` or when unconfigured; sanitized logging; never crashes caller.
- `src/utils/cloudinary.js` — signed avatar upload payload (`image/jpeg`, `image/png`, `image/webp`, max `2 MB`, scoped to `learnnest/avatars/<userId>/`), Cloudinary Admin API verification (`cloudinary.api.resource`), and safe old-asset deletion (`cloudinary.uploader.destroy`).
- `src/utils/userSerializer.js` — safe self-user serializer excluding security fields and private remarks.
- `src/middlewares/auth.js` — Bearer JWT verifier (1-day expiry) checking user existence, `status === 'active'`, and `tokenVersion`.
- `src/middlewares/requireRole.js` — role guard returning `403 FORBIDDEN`.
- `src/middlewares/requirePasswordChanged.js` — blocks non-allowed protected endpoints with `403 MUST_CHANGE_PASSWORD`.
- `src/middlewares/rateLimiter.js` — added `createLoginRateLimiter` (keyed by IP + normalized username) and `createForgotPasswordRateLimiter` (keyed by IP).
- `src/modules/auth/` — `auth.validation.js`, `auth.service.js`, `auth.controller.js`, `auth.routes.js`.
- `src/modules/me/` — `me.validation.js`, `me.service.js`, `me.controller.js`, `me.routes.js`.
- `src/modules/uploads/` — `uploads.validation.js`, `uploads.service.js`, `uploads.controller.js`, `uploads.routes.js`.
- `src/app.js` — wired `/api/v1/auth`, `/api/v1/me`, `/api/v1/uploads` (`trust proxy` = `1` for Render).
- `scripts/seedAdmin.js` — idempotent admin seed (`mustChangePassword: true`).
- `tests/auth.test.js` — integration tests covering all auth, role, profile, upload, sibling-email, rate-limit, and seed behaviors on `MONGODB_URI_TEST`.

### Client (`client/`)
- `package.json`, `package-lock.json` — added `react-hook-form`, `@hookform/resolvers`, `zod`.
- `src/lib/axios.js` — attaches Bearer token; single-shot `401` expiration handling (no redirect loops).
- `src/features/auth/api/authStorage.js`, `useAuth.js`, `AuthContext.jsx`.
- `src/features/auth/components/AuthCardLayout.jsx`.
- `src/features/auth/pages/LoginPage.jsx`, `ForgotPasswordPage.jsx`, `ResetPasswordPage.jsx`, `ChangePasswordPage.jsx`, `ProfilePage.jsx`.
- `src/app/layouts/RoleShell.jsx`, `AdminLayout.jsx`, `TeacherLayout.jsx`, `StudentLayout.jsx`, `ParentLayout.jsx`, `RouteGuards.jsx`.
- `src/features/dashboards/AdminDashboardPage.jsx`, `TeacherDashboardPage.jsx`, `StudentDashboardPage.jsx`, `ParentDashboardPage.jsx` (placeholders only).
- `src/app/providers.jsx`, `src/app/router.jsx`.

### Docs
- `docs/5 - LearnNest_Roadmap.md` (marked Section 1: 1.1, 1.2 done; 1.3 not started).
- `docs/summaries/part-1.2.md`.

## 3. Endpoints built (under `/api/v1`)
- `POST /auth/login` (public, rate limited by IP + username)
- `POST /auth/forgot-password` (public, rate limited by IP; non-blocking email dispatch; separate token + username per account when siblings share an email)
- `POST /auth/reset-password` (public; rejects expired, reused, deleted, and inactive users; hashed single-use 30-min token; increments `tokenVersion`)
- `POST /auth/change-password` (auth, allowed during `mustChangePassword`; returns fresh JWT; increments `tokenVersion`)
- `POST /auth/logout-all` (auth, allowed during `mustChangePassword`; increments `tokenVersion`)
- `GET /me` (auth, allowed during `mustChangePassword`)
- `PATCH /me` (auth, allowed during `mustChangePassword`; strict schema rejects protected fields; verifies avatar through Cloudinary Admin API; deletes old avatar after DB save)
- `POST /uploads/sign` (auth, blocked during `mustChangePassword`; signs `avatar` upload only)

## 4. Collections and fields used
- **`users`**: `role`, `username`, `name`, `email`, `phone`, `avatar`, `status`, `passwordHash`, `mustChangePassword`, `tokenVersion`, `resetTokenHash`, `resetExpiry`, `notificationPrefs`, `studentProfile`, `teacherProfile`, `createdAt`, `updatedAt`.
- Indexes synced: `username` (unique), `studentProfile.admissionNo` (unique, sparse), `role + status`, `studentProfile.parentIds`, `name`. `email` is NOT unique.

## 5. Tests run, with real results
- **Integration & unit tests (`npm test`, Vitest `5.1.2` on `MONGODB_URI_TEST`, zero real emails sent)**: **PASS** — `5` files, `31` tests passed (`15.66s`, **0 Mongoose warnings** after switching `{ new: true }` → `{ returnDocument: 'after' }`):
  - `tests/env.test.js`: 2 passed
  - `tests/helpers.test.js`: 9 passed
  - `tests/testDb.test.js`: 6 passed
  - `tests/health.test.js`: 5 passed
  - `tests/auth.test.js`: 9 passed (indexes + duplicate sibling emails, idempotent `seedAdmin`, case-insensitive login + identical invalid errors + inactive status order, login IP+username rate limit + forgot IP rate limit, `mustChangePassword` allow/block + change password + logout-all, non-blocking sibling forgot-password + hashed single-use 30-min token + expired/inactive/deleted rejections + Brevo failure safety, `PATCH /me` protected fields + Cloudinary API verification + oversize rejection & cleanup + old avatar deletion + clear avatar, role guard + expired JWT)
- **Client production build (`npm run build`)**: **PASS** — clean lazy-split chunks generated. *(Re-verified after `RoleShell` and `ProfilePage` fixes.)*
- **Raw hex color scan on `client/src/` (excluding `src/styles/index.css`)**: **PASS** — `0` matches.
- **Browser check (against temp `browser_admin` on `MONGODB_URI_TEST`, cleaned up afterward)**:
  - Host verified origin `http://localhost:5173`; `0` console errors reported.
  - Verified `/ → /login`, `/forgot-password`, `/reset-password` (missing token state), invalid login alert, case-insensitive login (`BROWSER_ADMIN`) → forced `/change-password`, direct `/admin` blocked during `mustChangePassword`, password change → `/admin`, `/profile` in Dark theme, `360x800` mobile layout (`0` horizontal overflow; `maxRight: 345px`, scrollbar `15px`), and `Logout all devices` confirmation modal → `/login`.
  - **Issues caught & fixed in code afterward:**
    1. Duplicate `Profile` link in mobile bottom nav (`RoleShell.jsx`) — filtered `/profile` out of `quickNavItems`.
    2. Nested `<button>` inside `<Link>` on `ProfilePage.jsx` — replaced with styled `<Link>`.
    3. Verified Tailwind `md:flex` / `md:hidden` compiled properly in CSS (`@media(min-width:48rem)`); desktop `<aside>` was hidden only because the browser subagent pane was narrower than `768px`.

## 6. Not done, known issues, assumptions
- The two post-browser fixes (`RoleShell.jsx` duplicate mobile `Profile` item and `ProfilePage.jsx` `<Link>` semantics) passed `npm run build` but were not re-checked in a second browser pass.
- Real Cloudinary direct upload from browser and real Brevo email delivery were not run end-to-end in 1.2 (covered via mocks/stubs in integration tests).
- `server/.env` has `ADMIN_EMAIL=<SET_ADMIN_EMAIL>` placeholder; `npm run seed:admin` against the main database was not run yet until you set a real email.
- Minor Vite build notice from `zod/v4` dependency comments (harmless Rollup annotation warnings).

## 7. Manual steps for you
1. Replace `ADMIN_EMAIL=<SET_ADMIN_EMAIL>` in `server/.env` with your real admin email, and update `ADMIN_PASSWORD` to a strong temporary password if desired, then run `npm run seed:admin`.
2. Finish the two `check:services` items from 1.1 if still pending (Brevo IPv6 allowlist + saved `GEMINI_MODEL`).
3. Verify `/admin` and `/profile` at full desktop width (`>=768px`) and `360px` mobile width to confirm the fixed mobile bottom nav (`Dashboard | Profile | Menu`).
4. Ready for Section 1, Prompt 1.3 (user management) when you say.
