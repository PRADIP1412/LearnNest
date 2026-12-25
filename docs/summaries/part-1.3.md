# Part 1.3 Summary — User Management & Audit Logging

## 1. Features done (IDs)
- **A2** — Admin-created accounts (`admin`, `teacher`, `student`, `parent`), random one-time temporary password forcing first-login change, activate/deactivate (no hard delete, revokes sessions immediately), admin reset-password (blocks self-reset).
- **B1** — Auto-generated atomic student ID (`LN2026-0001`), never reused even on rolled-back admissions; default student username; reserved format rejected for non-students and custom usernames.
- **B2** — Student documents: signed private (`type: 'authenticated'`) Cloudinary upload (`PDF/JPG/PNG`, max `5 MB`), server-side Cloudinary Admin API verification, truly expiring `private_download_url` links (`expires_at`, 10 min), and Cloudinary deletion on remove.
- **B5** — Guardian consent recorded against a linked parent account with timestamp; removing a consenting parent requires confirmation and clears the consent.
- **C1** — Teacher profile fields (`qualification`, `experience`, `joinDate`). Subjects and availability come in Section 2.
- **K9** — `activityLogs` collection and read-only admin page storing only changed fields, with passwords, tokens, and document links stripped.
- Reusable `counters`, `activityLogs`, and `notifications` models and services ready for later sections.

## 2. Files added or changed
### Server (`server/`)
- New models: `src/models/Counter.js`, `src/models/ActivityLog.js`, `src/models/Notification.js`
- New services: `src/services/counter.service.js`, `src/services/activityLog.service.js`, `src/services/notification.service.js`
- Updated: `src/utils/cloudinary.js` (`signStudentDocumentUpload`, `verifyUploadedStudentDocument`, `getExpiringDocumentUrl` via `cloudinary.utils.private_download_url`, `deleteCloudinaryAsset`)
- Updated: `src/modules/uploads/` (`uploads.validation.js`, `uploads.service.js`, `uploads.controller.js`) — added admin-only `purpose: 'student_document'`
- New modules:
  - `src/modules/users/` — `users.validation.js`, `users.service.js`, `users.controller.js`, `users.routes.js`
  - `src/modules/activityLogs/` — `activityLogs.validation.js`, `activityLogs.service.js`, `activityLogs.controller.js`, `activityLogs.routes.js`
- Updated: `src/app.js` — wired `/api/v1/users` and `/api/v1/activity-logs` (admin-only in 1.3)
- Tests: added `tests/users.test.js`; updated `tests/auth.test.js` delete-option assertions

### Client (`client/`)
- New hooks/components: `src/features/users/api/useUsers.js`, `src/features/users/components/TempPasswordModal.jsx`
- New pages:
  - `src/features/users/pages/UsersListPage.jsx` (`/admin/users`)
  - `src/features/users/pages/UserCreatePage.jsx` (`/admin/users/new`)
  - `src/features/users/pages/UserDetailPage.jsx` (`/admin/users/:id`)
  - `src/features/activityLogs/pages/ActivityLogsPage.jsx` (`/admin/activity-logs`)
- Updated: `src/app/layouts/AdminLayout.jsx`, `src/features/dashboards/AdminDashboardPage.jsx`, `src/app/router.jsx`
- Visual polish fixes from browser review:
  - `src/styles/index.css` & `src/components/ui/Select.jsx` (explicit `appearance: none` to remove duplicate native dropdown arrow)
  - `src/components/ui/Tabs.jsx` (`ln-no-scrollbar` to hide native scrollbar on 360px horizontal tab scroll)
  - `src/components/ui/Modal.jsx`, `Drawer.jsx`, `Toast.jsx` (raised Modal/Drawer to `z-[60]` above Toast `z-40`)
  - `src/features/users/pages/UserCreatePage.jsx` (removed redundant toast that overlapped `TempPasswordModal`)
  - `src/app/layouts/RoleShell.jsx` (added `shrink-0` on mobile hamburger button)

### Docs
- `docs/5 - LearnNest_Roadmap.md` (marked Section 1 complete: 1.1, 1.2, 1.3 done)
- `docs/summaries/part-1.3.md`

## 3. Endpoints built (under `/api/v1`)
All `/users` and `/activity-logs` routes require `auth` + `requirePasswordChanged` + `requireRole('admin')`:
- `GET /users` (paginated, role/status/search/sort filters)
- `POST /users` (student ID auto-generation, duplicate student warning `409 DUPLICATE_STUDENT_WARNING`, existing parent match suggestion `409 EXISTING_PARENT_MATCH`, transactional student + inline new parent creation, one-time temp password)
- `GET /users/:id` (safe admin detail, linked parents/children, 10-min expiring `private_download_url` document links)
- `PATCH /users/:id` (strict schema rejecting `role`/`username`/security fields; edits all basic + student + teacher fields; parent-only linking; guardian consent; consent-removal confirmation `409 CONSENT_PARENT_REMOVAL_CONFIRM`; verified doc add/remove; self-deactivate & last-active-admin protections; deactivation revokes sessions)
- `POST /users/:id/reset-password` (blocks self-reset; new temp password; revokes sessions; forces password change; never logs password)
- `POST /uploads/sign` (extended with admin-only `purpose: 'student_document'`, `type: 'authenticated'`, PDF/JPG/PNG, max `5 MB`)
- `GET /activity-logs` (read-only, paginated, filters: `entity`, `entityId`, `action`, `actorId`)

## 4. Collections and fields used
- **`users`**: identity, security, `notificationPrefs`, `studentProfile` (`admissionNo`, `dob`, `gender`, `address`, `parentIds`, `documents`, `guardianConsent`), `teacherProfile` (`qualification`, `experience`, `joinDate`).
- **`counters`**: `key` (unique), `value`, `expiresAt` (TTL index; omitted for permanent student ID sequences).
- **`activityLogs`**: `actorId`, `action`, `entity`, `entityId`, `before`, `after` (diff-only, redacted), `createdAt`, `updatedAt`.
- **`notifications`**: `userId`, `type`, `title`, `body`, `link`, `readAt`, `emailedAt`, `dedupeKey` (unique sparse), 90-day TTL on `createdAt`.

## 5. Tests run, with real results
- **MongoDB DB-name startup guard (`env.js`, `testDb.js`, `env.test.js`)**: **PASS** — rejects missing database names and double slashes (`//dbname`) before database names; `node server/src/server.js` failed fast with clear messages when tested against invalid URIs.
- **Full Vitest + Supertest suite (`npm test` on `learnnest_test`)**: **PASS** — `6` files, `40` tests passed (`33.89s`, `0` warnings):
  - `tests/health.test.js`: 5 passed
  - `tests/env.test.js`: 3 passed
  - `tests/helpers.test.js`: 9 passed
  - `tests/testDb.test.js`: 6 passed
  - `tests/auth.test.js`: 9 passed
  - `tests/users.test.js`: 8 passed
- **Client production build (`npm run build`)**: **PASS** — `1862` modules transformed in `15.32s`.
- **Raw hex scan on `client/src/` (excluding `styles/index.css`)**: **PASS** — `0` matches.
- **Admin seed (`npm run seed:admin`)**: **PASS** — created `admin` in `learnnest` (`mustChangePassword: true`).
- **External services (`npm run check:services`, Cloudinary upgraded to ping+upload+delete)**: **6/6 PASS**
  - `PASS` MongoDB (connect + transaction) — `1394ms`
  - `PASS` Cloudinary (ping + upload + delete) — `2323ms`
  - `PASS` Razorpay (test order, 100 paise) — `339ms`
  - `PASS` Brevo (account check) — `734ms` (`1` plan entry)
  - `PASS` Gemini (`gemini-3.5-flash-lite`) — `4291ms`
  - `PASS` LiveKit (list rooms) — `339ms` (`0` active rooms)
- **Real Cloudinary upload, open, expiry & cleanup test**: **PASS**
  - Avatar (`upload`): uploaded & opened (`HTTP 200`), deleted (`ok`).
  - Private student image (`image`, `authenticated`): fresh `private_download_url` `HTTP 200`, expired link **`HTTP 401`** (`Stale request - expires_at ... has passed`), deleted (`ok`).
  - Private student PDF (`raw`, `authenticated`): fresh `private_download_url` `HTTP 200`, expired link **`HTTP 401`**, deleted (`ok`).
- **Real Brevo password reset email test**: **PASS** — `{ sent: true, skipped: false }` to `makwanapradip1412@gmail.com`; **confirmed received by user** (no password was changed).
- **360px visual re-check (on isolated `learnnest_test`, cleaned up: `2` users, `1` log, `1` counter deleted)**:
  - Mobile role tab scrollbar hidden & `0` horizontal overflow: **PASS**.
  - `TempPasswordModal` not overlapped by toast: **PASS**.
  - Duplicate `<select>` arrow: Chromium still rendered the native triangle with `appearance: none`, so `Select.jsx` was simplified to a single clean native arrow (no custom chevron), and mobile header subtitle was hidden below `768px` in `RoleShell.jsx`/`AppShell.jsx`. *(Rebuilt cleanly; not re-checked in a second browser pass.)*

## 6. Not done, known issues, assumptions
- `Select.jsx` single-arrow & mobile header subtitle fixes passed `npm run build`; not yet re-checked in a second browser pass.
- `RAZORPAY_WEBHOOK_SECRET` is still `<SET_LATER>` (needed before Section 3.2).
- Note: your earlier `seed:admin` (before DB names were restored) left one unused admin document in Atlas's default `test` database; the active database is now `learnnest`.

## 7. Manual steps for you
1. Optional cleanup: you may drop the unused default `test` database in MongoDB Atlas if you don't need it.
2. Quick glance at `/admin/users` at `360px` to confirm the single native `<select>` arrow and spacious mobile header.
3. Set `RAZORPAY_WEBHOOK_SECRET` in `server/.env` before Section 3.2.
4. **Section 1 is fully verified (6/6 services, 40/40 tests, real Cloudinary expiry + Brevo email confirmed).** Ready for **Section 2, Prompt 2.1** whenever you say.
