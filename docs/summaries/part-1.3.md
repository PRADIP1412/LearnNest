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
- **Full Vitest + Supertest suite (`npm test`, run with shell override pointing `MONGODB_URI_TEST` to `learnnest_test`)**: **PASS** — `6` files, `39` tests passed (`29.56s`, 0 warnings)
  - `tests/health.test.js`: 5 passed
  - `tests/env.test.js`: 2 passed
  - `tests/helpers.test.js`: 9 passed
  - `tests/testDb.test.js`: 6 passed
  - `tests/auth.test.js`: 9 passed
  - `tests/users.test.js`: 8 passed (non-admin `403`, required username & reserved ID format & duplicate username `409`, concurrent atomic student IDs + rollback skipping `LN2026-0003`, duplicate student warning & parent phone/email match suggestion & transactional student+parent creation, parent-only linking & consent validation & consent clear on removal, role/protected fields blocked & self-deactivate/self-reset blocked & session revocation & zero leaked passwords in logs, diff-only redacted activity logs & private doc signing/verification/deletion, idempotent notifications & paginated activity logs)
- **Client production build (`npm run build`)**: **PASS** — `1862` modules transformed in `6.77s` (rebuilt after visual polish fixes).
- **Raw hex scan on `client/src/` (excluding `styles/index.css`)**: **PASS** — `0` matches.
- **Browser check (on isolated `learnnest_test` DB, cleaned up afterward: `3` users, `3` logs, `1` counter deleted)**:
  - Host-verified origin `http://localhost:5173`; `0` console errors.
  - Verified login → `/admin`, `/admin/users` tabs/filters/search, `/admin/users/new` creating Student + inline Parent, `TempPasswordModal` showing both credentials (`ln2026-0001` & `browser_parent`), detail page recording Guardian Consent, Remove-parent warning modal, Reset Password & Deactivate confirmation modals, `/admin/activity-logs` Drawer showing only changed fields with no secrets/URLs, Light & Dark themes, and `360x800` mobile width (`0` horizontal overflow, table rendered as stacked cards).
  - **1.2 fixes verified:** (1) mobile bottom nav labels = `["Dashboard", "Users", "Activity Logs", "Profile", "Menu"]` (single `Profile`, no duplicate); (2) `/profile` has `0` `<button>` elements inside `<a>` tags.
  - **Visual bugs caught in screenshot & fixed afterward:** duplicate native `<select>` arrow, Toast overlapping `TempPasswordModal`, native horizontal scrollbar on mobile role tabs. *(Rebuilt cleanly; not re-checked in a second browser pass.)*
- **Live Cloudinary expiring-link HTTP test**: **BLOCKED BY ACCOUNT PERMISSION** — `uploader.upload` (`authenticated` and `private`) returned `HTTP 403`: `Request forbidden due to missing permissions (actions=["create"])`. Method verified in official Cloudinary docs (`cloudinary.utils.private_download_url` with `type: 'authenticated'` and `expires_at` Unix seconds, non-CDN API endpoint).

## 6. Not done, known issues, assumptions
- **Important `.env` discovery:** `server/.env`'s `MONGODB_URI` and `MONGODB_URI_TEST` currently end at `/` with **no database name**. Because of that, your earlier `npm run seed:admin` wrote `admin` into Atlas's default `test` database (`test.users: 1`), while `learnnest_test` was empty. Tests and the browser check were run with shell-env overrides pointing explicitly to `/learnnest` and `/learnnest_test` (without altering your `server/.env`).
- **Cloudinary API key permission:** Your current `CLOUDINARY_API_KEY` lacks `create` permission (can `ping`, cannot upload). Live browser document/avatar upload and live expiring-link HTTP verification cannot succeed until upload permission is enabled in Cloudinary Console.
- The 3 visual polish fixes (`Select.jsx`, `Tabs.jsx`, `Modal`/`Drawer`/`Toast` z-index + removed duplicate toast) passed `npm run build` but were not re-checked in a second browser pass.
- Brevo IPv6 allowlist and `GEMINI_MODEL` (`gemini-3.8-flash` → `gemini-3.5-flash-lite`) from 1.1 remain pending external account/env steps.

## 7. Manual steps for you
1. **Restore DB names in `server/.env`:** append `learnnest?retryWrites=true&w=majority` to `MONGODB_URI` and `learnnest_test?retryWrites=true&w=majority` to `MONGODB_URI_TEST`, then re-run `npm run seed:admin` so your admin lives in `learnnest`.
2. **Cloudinary API key:** Enable `create` (upload) and `delete` permissions (or use a full-access API key) in Cloudinary Console → Settings → API Keys, then test uploading a student PDF/image and verifying an expired `private_download_url` fails.
3. **Quick visual re-check:** Run `npm run dev` and glance at `/admin/users` on `360px` to confirm the single `<select>` arrow, hidden mobile tab scrollbar, and unobstructed `TempPasswordModal`.
4. **External services from 1.1:** Authorize Brevo IPv6 + update `GEMINI_MODEL=gemini-3.5-flash-lite` if still pending.
5. Ready for **Section 2, Prompt 2.1** (Academics & Teachers) whenever you say.
