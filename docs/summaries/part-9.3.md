# Summary — Section 9, Prompt 9.3 (FE3: PTM & FE12: Student ID Card QR + PWA)

**Branch:** `enhancements` (branched from `v1.0`; **not** merged into `master`, no deployment performed)
**Package added:** `qrcode` on `server/` only (0 vulnerabilities). Zero new client packages.

---

## 1. Database & Schema Changes
- **New collection `ptmslots`** (`server/src/models/PtmSlot.js`):
  - Fields: `teacherId`, `date` (IST `YYYY-MM-DD`), `startMin`, `endMin`, `startAt`, `endAt`, `mode` (`in_person | phone | online`), `locationOrLink`, `status` (`available | booked | completed | cancelled`), `booking` (`parentId`, `studentId`, `batchId`, `note`, `bookedAt`), `conflictWarning`, `cancelledAt`, `cancelledBy`, `cancelReason`, `cancelledByLeaveId`, `completedAt`, `completedBy`, `createdBy`.
  - Indexes: `{ teacherId: 1, date: 1, startMin: 1 }`, `{ 'booking.parentId': 1, date: 1, startMin: 1 }` (sparse), `{ 'booking.studentId': 1, date: 1, startMin: 1 }` (sparse), `{ status: 1, startAt: 1 }`.
- **New collection `studentidcards`** (`server/src/models/StudentIdCard.js`):
  - Stores a 32-byte random opaque base64url `token` (zero PII, zero auth privilege — re-downloading preserves the same printed QR).
  - Indexes: `{ token: 1 }` unique, `{ studentId: 1 }` unique partial where `status === 'active'`, `{ studentId: 1, issuedAt: -1 }`.
- **Updated `users`** (`server/src/models/User.js`): added `ptmLockSeq` (`select: false`) to serialize overlapping PTM bookings per parent and per student without touching `tokenVersion`.
- Registered `PtmSlot.js` and `StudentIdCard.js` in `server/scripts/ensureIndexes.js` (**not** run against the real `learnnest` database).
- Docs updated: `docs/2 - Database_Design.md`, `docs/3 - API_List.md`, `docs/5 - LearnNest_Roadmap.md`.

---

## 2. Backend Changes
- **PTM (`server/src/services/ptm.service.js`, `server/src/modules/ptm/ptm.routes.js`):**
  - Routes under `/api/v1/ptm` (`admin`, `teacher`, `parent` only; students `403`).
  - Rejects past slots, invalid duration (`10–120m`), non-`https://` online links, inactive teachers, approved leave, materialized classes/substitutes, **un-generated future timetable classes** (reusing `getAffectedClassesForTeacherRange`), and overlapping PTM slots (`scheduleLockSeq`).
  - Booking rechecks teacher status, leave, classes, substitutes, and un-generated timetable, and refuses slots with `conflictWarning` (`#1`, `#2`).
  - Double-booking prevented via atomic conditional `findOneAndUpdate({ _id, status: 'available', conflictWarning: null, startAt: { $gt: now } })`.
  - Parent AND child overlap prevented concurrently by locking sorted `[parentId, studentId]` `ptmLockSeq` inside a MongoDB transaction (`#3`).
  - Past bookings are never overwritten (`#4`): parent cancellation leaves the cancelled record intact and creates a fresh `available` slot document if still future and conflict-free.
  - Lifecycle hooks wired into:
    - `users.service.js`: deactivation (teacher/student/parent) & **unlinking a parent from a child** (`#5`).
    - `enrollments.service.js`: transfer / promote / withdraw.
    - `batches.service.js`: teacher reassignment & **timetable saves** (`#2`).
    - `lectures.service.js`: extra class & reschedule.
    - `leaves.service.js`: approved leave (auto-cancels conflicting booked & unbooked PTMs and notifies both sides).
    - `cover.service.js`: substitute assignment (dynamic import to avoid circular ESM init).
- **Student ID Card QR (`server/src/services/idCard.service.js`, `server/src/services/idCardPdf.service.js`, `server/src/modules/idCards/idCards.routes.js`):**
  - Routes under `/api/v1/id-cards`.
  - Student PDF auto-issues **only if the student has never had any card**; after revocation only admin can issue (`409 ID_CARD_REVOKED`).
  - PDFKit renders a CR80-proportioned card centered on printable A4 with bundled Noto fonts, institute logo, PNG/JPEG photo (3s timeout; WebP/broken/missing falls back cleanly to initials), name, admission number, course, batch, academic year, and QR (`${CLIENT_URL}/verify-id/${token}` with zero personal data).
  - `GET /id-cards/verify/:token` requires `admin` or `teacher` login (`401` guest, `403` student/parent) and checks live card status, active user, active enrollment, and **`academicYear` match** (`expired` otherwise, `#6`).
  - Admin can issue, atomically revoke+reissue, revoke, and download PDFs.

---

## 3. PWA & Frontend Changes
- **Static PWA assets (zero new client packages):**
  - `client/public/manifest.webmanifest`
  - `client/public/offline.html` (Calm Study Desk, respects dark mode)
  - `client/public/icons/icon-192.png`, `icon-512.png`, `icon-maskable-512.png`
  - `client/public/sw.js`: static-only allowlist (`/offline.html`, `/manifest.webmanifest`, `/icons/*`, `/assets/*`); explicitly skips `/api/`, `/socket.io/`, cross-origin requests, non-GET, and `Authorization` requests; navigation is **network-first** with `/offline.html` fallback (`#9`); retains the single most recent previous assets cache so lazy-loaded chunks in already-open tabs do not break (`#9`); never touches IndexedDB (`#10`); never auto-calls `skipWaiting()`.
  - `client/vite.config.js`: build-step stamps a unique `SW_VERSION` into `dist/sw.js`.
  - `client/index.html` & `client/vercel.json`: manifest/meta tags + `no-cache, no-store, must-revalidate` headers on `/sw.js` and `/manifest.webmanifest`, excluded from SPA rewrite.
- `client/src/components/pwa/PwaUpdateBanner.jsx` *(mounted in `App.jsx`)*: registers `/sw.js` in production builds only; never reloads automatically; shows **"Update available"** with **Update now** / **Later** and hides on `/live/`, `/tests/:id/take`, `/fees`, or when busy (`#8`).
- `client/src/features/auth/api/AuthContext.jsx`: clears the entire TanStack Query cache (`queryClient.clear()`) on logout and session expiry without deleting IndexedDB or static offline files (`#10`).
- `client/src/lib/safeRedirect.js`, `RouteGuards.jsx`, `LoginPage.jsx`: `?next=` return path strictly validated as an internal path only (`#7`).
- **New UI:**
  - `client/src/features/ptm/` (`/admin/ptm`, `/teacher/ptm`, `/parent/ptm`) + nav links.
  - `client/src/features/idCard/` (`/student/id-card`, `/verify-id/:token`, `AdminStudentIdCardPanel` on `UserDetailPage.jsx`) + student nav link.

### Bug Caught & Fixed During Verification
- `GuestOnly` in `client/src/app/layouts/RouteGuards.jsx` redirected immediately to the role dashboard after `setSession()`, overriding `LoginPage`'s safe `?next=` redirect to `/verify-id/:token`. Updated `GuestOnly` to honor `getSafeInternalPath`, rebuilt `dist/`, and re-verified both `/verify-id/:token` redirect and rejection of `?next=https://evil.example`.

---

## 4. Verification Results (Real Runs Only)

### Automated Tests
- **Targeted run (4 files):** `enhancements93`, `users`, `academics`, `securityAudit81` — **`4/4` files, `21/21` tests passed** (`120.57s`).
- **Full server suite (single run):** `npm --prefix server test` — **`29/29` test files, `136/136` tests passed**, duration `717.23s`.
  - New `server/tests/enhancements93.test.js` (`3` tests, `23023ms`):
    - PTM: un-generated timetable clash (`#2`), booking recheck & `conflictWarning` block (`#1`), concurrent double-booking & concurrent two-parent same-child overlap (`#3`), parent cancel preserving cancelled doc & creating fresh available slot (`#4`), parent unlinking (`#5`), approved leave auto-cancel, notifications
    - ID Card QR: first-time auto-issue vs post-revocation `409` (Answer `#2`), broken photo URL fallback (`%PDF-`), zero-PII token, verify roles (`401`/`403`/`200`), teacher-safe payload, `academicYear` mismatch → `expired` (`#6`), inactive student, revoke/reissue
    - PWA static files & `getSafeInternalPath` rejection tests (`#7`)

### Production Client Build
- Final `npm --prefix client run build` (after `GuestOnly` fix): **Passed** (`17.29s`, `2009 modules transformed`), `dist/sw.js` stamped with `SW_VERSION`, 3 PNG icons present in `dist/icons/`.

### Browser Verification (`vite preview` production build, `360x800`, Light & Dark)
- **PWA static serving:** `/login` (`<link rel="manifest">`), `/manifest.webmanifest` (`200`, valid JSON, 3 icons), `/offline.html` (`200`, `"You are offline"`), `/sw.js` (`200`, stamped `SW_VERSION`), and after rebuilding `vite preview`, the real **`"Update available"`** banner (`Update now` / `Later`) rendered cleanly above the mobile bottom nav in Dark mode!
- **QR scan redirect & verification:**
  - Logged-out `/verify-id/:token` redirected to `/login?next=...`.
  - After `GuestOnly` fix, teacher sign-in automatically redirected back to `/verify-id/:token` showing `"Valid Student ID Card"` and `"Valid"` badge (`0px` overflow Light & Dark).
  - `/login?next=https://evil.example` rejected the external URL and landed on `/teacher`.
- **PTM & ID Card UI (`360x800`, Light & Dark, `0` console errors, `0` HTTP `>=400`):**
  - `/teacher/ptm`: `0px` Light & Dark (`New Slot`, `9.3 Demo Room` rendered).
  - `/parent/ptm`: `0px` Light & Dark (`Available` tab showed `Book Slot`).
  - `/student/id-card`: `0px` Light & Dark (`Active`, `Download ID Card PDF`); no PTM link in student nav (`/student/ptm` renders 404).
  - `/admin/ptm`: `0px` Light & Dark (`New Slot`, tabs, `9.3 Demo Room`).
  - `/admin/users/:id`: `0px` Light & Dark (`Student ID Card` panel with `Download PDF`, `Reissue`, `Revoke`).
- Temporary 9.3 demo fixtures on `learnnest_demo` were deleted and both temp servers were stopped.

---

## 5. Not Run / Sandbox Limitations (Honest Notes)
- **Browser sandbox limitation:** The automated browser worker does not expose `navigator.serviceWorker.getRegistrations()`, `caches.keys()`, `localStorage`, or `indexedDB.databases()`, so runtime Cache Storage inspection and IndexedDB survival after logout could not be queried directly inside the worker script. Manual verification in Chrome DevTools (`Application → Service Workers / Cache Storage / IndexedDB`) on the production build is recommended before deployment.
- **Production DB:** `server/scripts/ensureIndexes.js` was updated with `PtmSlot.js` and `StudentIdCard.js`, but was **not** run on the real `learnnest` database per instructions.
- **Pre-existing repo state:** Deleted `docs/sample-syllabus.pdf` remains untouched and uncommitted.
