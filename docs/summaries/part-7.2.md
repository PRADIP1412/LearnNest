# Part 7.2 Summary — Global Search (K4), CSV Student Import (K5), Reports (K5), Settings/Website (K7) & Cleanup

**Date:** 2026-12-28  
**Status:** Done (**Section 7 complete**; Section 8 not started)

## 1. Features done (IDs)
- **Step 0 Baseline:** Full server test suite passed in one single run before any 7.2 edits: **`23/23` files, `111/111` tests** (`592.25s`).
- **K4 — Global Search (`GET /api/v1/search?q=`):**
  - Admin & Teacher only (`403` for student/parent). Min `2` characters, Unicode NFC (Gujarati & Hindi safe), debounced `300 ms`, regex-injection safe via `escapeRegex`, capped at `8` items per group.
  - **Correction #3:** Teacher search sees **only** active batch students (by name/username/admissionNo — never email/phone/dob/address), linked parent **name only**, own active batches, and own taught courses/subjects. Zero teachers returned.
  - Header search bar mounted inside `RoleShell.jsx` for admin & teacher only.
  - List-page audit closed search/medium filter gaps on `TeacherBatchesPage.jsx` (`BatchesListPage`, `UsersListPage`, `AnnouncementsPage`, `DoubtsPage`, `AdminFeesPage`, `RecordedLecturesPage`, `MaterialsPage`, `QuestionBankPage` already had search + filters + paging).
- **K5 / B1 — Bulk CSV Student Import:**
  - `GET /api/v1/users/import/template` (UTF-8 BOM), `POST /api/v1/users/import/preview` (500-row cap, row errors, DB & in-CSV duplicate checks, existing-parent match, optional batch capacity check), `POST /api/v1/users/import/commit`.
  - **Correction #1:** Client commits in **25-row chunks with progress bar**, keeping each chunk's temporary passwords in tab memory only for one-time CSV download. Resuming after a dropped connection creates **zero duplicates** and lists skipped existing accounts under **`needsPasswordReset`** with links to reset.
  - **Correction #2:** Same name + DOB rows are flagged as `duplicate_warning` with a per-row **`Create anyway`** checkbox (`allowDuplicateRowIndices`).
  - Bulk welcome email is **off by default**. Temporary passwords are never stored or logged in `activityLogs`.
- **K5 — General Reports & Export (`GET /api/v1/reports/{students,attendance,performance,fees}`):**
  - Filters + JSON preview + Excel-safe **UTF-8 BOM (`\uFEFF`) CSV** with `escapeCsvCell` formula-injection protection. Every CSV export logs `action: 'report.export'` in `activityLogs` (metadata/row count only).
  - **Correction #3:** Teacher gets `403` on `/reports/fees`. Teacher `/reports/students` (JSON & CSV) omits `dob`, `address`, `phone`, `email`, `parentName`, `parentPhone`, and `concessionPercent`.
  - **Correction #5:** `/reports/performance` (JSON & CSV) includes **closed and published work only** (draft, open, and unpublished offline tests excluded).
- **K7 — Institute Branding, Logo, PDFs, Emails & Public Website:**
  - Extended `Setting` schema + `PATCH /api/v1/settings` with `logo`, `address`, `contactPhone`, `contactEmail`, `websiteTagline`, `aboutText`, `timingsText`.
  - **Correction #4:** `purpose: 'institute_logo'` strictly accepts **PNG or JPG only** (`image/png`, `image/jpeg`, max `2 MB`, admin only, DB-scoped under `learnnest/<dbName>/branding/logo/...`). Orphan cleanup (`runOrphanUploadCleanupSweep`) treats `settings.logo.publicId` as referenced. Old logo is deleted **only after** the new one saves in MongoDB. Missing/broken logo URLs fail safely and never break PDFs or pages.
  - **Correction #6 (PDF shaping note):** Both `receiptPdf.service.js` and `reportCardPdf.service.js` now render dynamic institute name/address/contact/logo and use bundled Noto fonts (`NotoSans`, `NotoSansDevanagari`, `NotoSansGujarati`) for Gujarati and Hindi institute names so glyphs never appear as blank boxes. **Honest shaping limit:** PDFKit lacks a HarfBuzz OpenType Indic shaping engine, so complex Gujarati/Hindi conjuncts and matra repositioning may shape imperfectly (same known limitation documented in `part-3.2.md`).
  - Central email sender (`email.service.js`) appends dynamic institute name, address, phone, and email in every email footer.
  - `GET /api/v1/public` serves plain-text branding + active courses grouped by `medium` (`English` / `Gujarati`). Logged-out `/` renders `PublicLandingPage.jsx` with zero invented reviews, ratings, or fake counts. Logged-in `/` still redirects to each role's dashboard.
- **Cleanup:**
  - Removed `/ui-preview` route, `client/src/features/preview/UiPreviewPage.jsx`, unused `HomePage.jsx`, and `AppShell.jsx`.
  - Removed leftover `"Soon"` nav badge by activating `Reports` (`/admin/reports` and `/teacher/reports`) and cleaning `RoleShell.jsx`.

## 2. Files added or changed
### Server (`server/`)
- New: `src/modules/search/search.routes.js`, `src/services/studentImport.service.js`, `src/services/generalReports.service.js`, `tests/searchImportReportsPublic.test.js`.
- Updated: `src/models/Setting.js`, `src/utils/cloudinary.js`, `src/modules/uploads/{uploads.validation,uploads.service}.js`, `src/services/settings.service.js`, `src/modules/settings/settings.routes.js`, `src/modules/public/public.routes.js`, `src/modules/reports/reports.routes.js`, `src/modules/users/users.routes.js`, `src/services/assignments.service.js`, `src/services/receiptPdf.service.js`, `src/services/reportCardPdf.service.js`, `src/modules/payments/paymentsOnline.service.js`, `src/modules/performance/performance.routes.js`, `src/services/email.service.js`, `src/app.js`.

### Client (`client/`)
- New: `src/features/public/api/usePublicSite.js`, `src/features/public/pages/PublicLandingPage.jsx`, `src/features/search/components/GlobalSearchBar.jsx`, `src/features/users/pages/StudentImportPage.jsx`, `src/features/reports/pages/ReportsPage.jsx`.
- Removed: `src/features/preview/UiPreviewPage.jsx`, `src/app/HomePage.jsx`, `src/app/AppShell.jsx`.
- Updated: `src/app/router.jsx`, `src/app/layouts/{RouteGuards,RoleShell,AdminLayout,TeacherLayout}.jsx`, `src/features/users/pages/UsersListPage.jsx`, `src/features/comms/pages/AdminSettingsPage.jsx`, `src/features/academics/pages/TeacherBatchesPage.jsx`.

### Docs
- Updated: `docs/2 - Database_Design.md`, `docs/3 - API_List.md`, `docs/5 - LearnNest_Roadmap.md` (**Section 7 → Done**).
- Created: `docs/summaries/part-7.2.md`.

## 3. Bugs caught & fixed during testing
1. `studentImport.service.js` and `generalReports.service.js` initially read/wrote `dob`, `gender`, and `address` at the top level of `User` instead of **`studentProfile.{dob,gender,address}`**, breaking duplicate detection during CSV import. Fixed in both services and verified with tests.
2. PDFKit header/footer positioning in `receiptPdf.service.js` and `reportCardPdf.service.js` updated to set `doc.x`/`doc.y` explicitly before `writeMultiscriptText` / `writeText`.

## 4. Real Verification Results
- **Step 0 full suite (`npm --prefix server test`):** **PASS — `23/23` files, `111/111` tests** (`592.25s`).
- **New test suite (`npm --prefix server test -- tests/searchImportReportsPublic.test.js`):** **PASS — `1/1` file, `3/3` tests** (`20.83s`).
  - Covers global search (Gujarati/Hindi, min 2 chars, regex injection, teacher privacy), CSV import (UTF-8 BOM template, 500-row cap, duplicate `create anyway`, chunked resume + `needsPasswordReset`, no passwords logged, no bulk email), reports (all 4, UTF-8 BOM, formula injection, teacher privacy & `403` on fees, closed/published performance only, `report.export` audited), logo rules (PNG/JPG only, orphan reference, delete-old-after-save, missing logo safe PDF), Gujarati/Hindi PDF generation, email footer, and `/api/v1/public`.
- **Client production build (`npm --prefix client run build`):** **PASS** (`25.17s`), **`HEX_CHECK=0`**, **`LEFTOVER_CHECK=0`** (zero `ui-preview`, `UiPreviewPage`, `Coming soon`, or `>Soon<` occurrences).
- **Browser check (`http://localhost:5173` on `learnnest_test`, host-verified origin `http://localhost:5173`, `blocked_origins: none`):** **PASS** — `0` console errors, `0` unexpected HTTP errors (only expected `404` on `/ui-preview`), `0` horizontal overflow at `360×800`, Light & Dark themes verified across logged-out `/` landing page, `/ui-preview` 404, Admin (dynamic branding, no `Soon`, Gujarati search `વિજ્ઞાન`, import page default-off email, all 4 report tabs, settings fields), Teacher (scoped search, batch search+medium filter, no `Fees` tab, no private student columns), Student & Parent (no search bar). *(Screenshots withheld by host policy as sensitive pages.)*
- **Cleanup:** `72demo` records deleted from `learnnest_test` and both temporary dev servers stopped.

## 5. Open / Next
- **Section 7 (Dashboards, reports and website) is complete.**
- Full 24-file server suite was **not** re-run as a single invocation after 7.2 edits (Step 0 passed `23/23` `111/111` before edits; `searchImportReportsPublic.test.js` `3/3` passed after edits).
- **Section 8 (Final testing and deployment)** is not started.
- Deleted `docs/sample-syllabus.pdf` left untouched.
- Reminder: MongoDB Atlas network access is still temporarily `0.0.0.0/0` — tighten before production deploy (Section 8).
