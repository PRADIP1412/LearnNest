# Part 2.2 Summary — Step 0 Reconciliation, Smart Syllabus & Sync Spec

## 1. Features done (IDs)
- **Step 0 (Reconcile 2.1)** — Audited real Section 2.1 code against Database Design v2.2, API List v1.0, and `part-2.1.md`:
  - Confirmed `Enrollment` model & routes **already matched** the design (`status: active|transferred|promoted|left`, `from`/`to`/`reason`, `GET /enrollments`, `POST /enrollments`, `POST /enrollments/:id/move`, `POST /enrollments/:id/close`). Corrected inaccurate wording in `docs/summaries/part-2.1.md`.
  - Fixed real gaps: added **case-insensitive collated unique indexes** (`{ locale: 'en', strength: 2 }`) on `Course`, `Subject`, and `Batch`; tightened name normalization (trim + collapse spaces, letter required) and length limits (`2–60` for Course/Subject/Batch, `2–200` for Unit/Topic); checked target-year enrollment clash before writes in `moveEnrollment`; added tests for `GET /enrollments`, same-year duplicate across open batches, promote rollback on target-year clash, and case-insensitive duplicates.
- **D1 / Smart Syllabus (Prompt 2.2)**:
  - Structured `subjects.units` (`active | retired`) and nested `topics` (`estimatedClasses 1–100`, `status: active | retired`), `syllabus` metadata (`file`, `version`, `uploadedAt`, `uploadedBy`), admin-only `draft` (`select: false`), and `revision` (optimistic concurrency returning `409 REVISION_CONFLICT`).
  - Idempotent migration (`server/scripts/migrateSyllabusV2.js`) moving legacy `topics` → `"General"` unit preserving `_id`s; detects case-insensitive duplicates, reports them, and stops without deleting.
  - Private PDF-only upload (`max 10 MB`, `raw` + `authenticated`), server-side Cloudinary verification, 10-min expiring `private_download_url` links (authorised teachers/students/parents may view the **published** PDF, never the draft).
  - Gemini structured extraction (`@google/genai`, inline PDF bytes, prompt-injection defense, `responseSchema` + Zod validation, **does not** reject `/Encrypt` header alone, divides unit printed hours across that unit's topics, handles timeout, `503` bounded retry, daily AI quota in `counters`, `missing_subject`, `multiple_subjects`, `scanned_or_unreadable`, manual fallback).
  - Full draft workflow: survives refresh, edit/add/delete/reorder/merge/split units & topics, map renamed items to keep `_id`, central `syllabusUsage.service.js` `isInUse` check (retire in-use, delete unused, reactivate returning retired items with same `_id`), refuses empty syllabus or empty unit on confirm, shows affected batches before confirm, deletes discarded draft PDFs, and deletes old **published** PDF only **after** the new version saves successfully.
  - Strict access control: admin edits; qualified/assigned teachers, taking students (`subjectIds: []` means all), and their parents can view published syllabus + published PDF; everyone else gets `403`.
- **Step 2 (Spec only — not built):** created `docs/6_Syllabus_Sync_Rules.md` defining rules for Prompt 2.3.

### Step 0 Differences Found
| Area | Real Code vs Design | Resolution |
|---|---|---|
| `enrollments.status` | Code already used `left` (not `withdrawn`) | Corrected `part-2.1.md` |
| `enrollments` dates | Code already used `from`/`to`/`reason` | Corrected `part-2.1.md` |
| `enrollments` routes | Code already used `GET /enrollments`, `POST /enrollments`, `POST /:id/move`, `POST /:id/close` | Corrected `part-2.1.md` |
| `enrollments` extra fields | Code does not store redundant `courseId` or `movedToEnrollmentId` | Corrected `part-2.1.md` |
| Unique indexes | Were case-sensitive (no collation) | Upgraded `Course`, `Subject`, `Batch` unique indexes to `{ locale: 'en', strength: 2 }` |
| Name lengths & characters | Allowed up to `100` chars, no letter check | Tightened Course/Subject/Batch to `2–60` (letter required), Unit/Topic to `2–200` (letter required), whitespace collapsed |
| `GET /subjects` | Returned full `topics` to any logged-in user | Now returns safe summary list only; `GET /subjects/:id` strictly enforces role & subject ownership |
| `moveEnrollment` order | Checked target-year `clash` after batch decrement | Moved `clash` check before writes inside transaction |

## 2. Files added or changed
### Server (`server/`)
- Updated models: `src/models/Course.js`, `src/models/Batch.js`, `src/models/Subject.js`
- Updated util: `src/utils/academics.js` (normalization, length/letter Zod helpers)
- Updated upload signing/verification: `src/utils/cloudinary.js`, `src/modules/uploads/uploads.validation.js`, `src/modules/uploads/uploads.service.js`
- New services: `src/services/syllabusUsage.service.js`, `src/services/syllabusAi.service.js`
- New migration: `scripts/migrateSyllabusV2.js`
- Updated modules: `src/modules/courses/courses.validation.js`, `src/modules/batches/batches.validation.js`, `src/modules/enrollments/enrollments.service.js`, `src/modules/subjects/{subjects.validation.js,subjects.service.js,subjects.controller.js,subjects.routes.js}`
- Tests: updated `tests/academics.test.js`; added `tests/syllabus.test.js`

### Client (`client/`)
- Updated API hooks: `src/features/academics/api/useAcademics.js` (syllabus hooks + immediate cache sync on save/extract + `removeQueries` on confirm/discard)
- New pages: `src/features/academics/pages/SubjectSyllabusPage.jsx` (`/admin/subjects/:id/syllabus`), `src/features/academics/pages/SyllabusViewPage.jsx` (`/syllabus/:id`)
- Updated: `src/features/academics/pages/AcademicsPage.jsx`, `src/features/academics/pages/StudentBatchPage.jsx`, `src/features/academics/pages/TeacherBatchDetailPage.jsx`, `src/features/academics/pages/ParentChildrenPage.jsx`, `src/app/router.jsx`

### Docs
- Updated: `docs/2 - Database_Design.md`, `docs/3 - API_List.md`, `docs/5 - LearnNest_Roadmap.md` (Section 2 = `2.1–2.4`), `docs/summaries/part-2.1.md`
- Created: `docs/6_Syllabus_Sync_Rules.md`, `docs/summaries/part-2.2.md`

## 3. Endpoints built / updated (under `/api/v1`)
- `GET /subjects` (summary list, never leaks `draft` or full `units`)
- `GET /subjects/:id` (strictly role-scoped; published units + 10-min published PDF link for authorised viewers; `draft` & retired items & affected batches admin-only)
- `POST /subjects/:id/syllabus/extract` *(Admin)*
- `PUT /subjects/:id/syllabus/draft` *(Admin, optimistic `revision`)*
- `GET /subjects/:id/syllabus/compare` *(Admin)*
- `POST /subjects/:id/syllabus/confirm` *(Admin, optimistic `revision`, empty checks, retire/delete/reactivate, post-save old PDF cleanup)*
- `DELETE /subjects/:id/syllabus/draft` *(Admin, cleans up orphaned draft PDF)*
- `POST /uploads/sign` extended with admin-only `purpose: 'syllabus_pdf'` (`application/pdf`, max `10 MB`)

## 4. Collections and fields used
- **`subjects`**: `courseId`, `name`, `units [{ _id, title, order, status, topics [{ _id, name, order, estimatedClasses, status }] }]`, `syllabus { file, version, uploadedAt, uploadedBy }`, `draft` (`select: false`), `revision`, `status`, timestamps; collated unique `{ courseId, name }`.
- **`courses`**, **`batches`**: collated unique indexes (`{ locale: 'en', strength: 2 }`).
- **`counters`**: `ai_syllabus:<IST_DATE>` daily quota with TTL `expiresAt`.
- **`activityLogs`**: `subject.syllabus_extract`, `subject.syllabus_confirm`, `subject.syllabus_discard`.

## 5. Tests run, with real results
- **Full Vitest + Supertest suite (`learnnest_test`, sequential `fileParallelism: false`)**: **PASS** — `8` files, `50/50` tests passed:
  - Initial run: `49/50` (one test inserted a duplicate `'class 12'` directly into `courses` while the collated unique index was active, proving the DB index worked). Updated that test to drop the index temporarily to simulate a legacy pre-collation DB, then re-ran `tests/syllabus.test.js`: **`5/5` passed (`22.90s`)**.
  - `tests/academics.test.js`: `5` passed
  - `tests/auth.test.js`: `9` passed
  - `tests/users.test.js`: `8` passed
  - `tests/health.test.js`: `5` passed
  - `tests/helpers.test.js`: `9` passed
  - `tests/env.test.js`: `3` passed
  - `tests/testDb.test.js`: `6` passed
- **Real Gemini extraction (`docs/sample-syllabus.pdf`, subject `"Data Mining and Data Warehousing"`, `gemini-3.5-flash-lite`)**: **PASS (`14s`)**
  - `matchStatus`: `"found"` (detected 11 subjects total, warned others were ignored, extracted ONLY the 4 DMDW units with zero topics from other subjects and printed unit hours divided evenly across topics):
    1. `Introduction to Data Mining` (`15h` → `3, 3, 3, 3, 3`)
    2. `Data Preprocessing` (`15h` → `3, 4, 4, 4`)
    3. `Data Warehousing and Online Analytical Processing` (`15h` → `5, 5, 5`)
    4. `Classification, Clustering and Data Warehousing in Indian Knowledge System` (`15h` → `7, 8`)
- **Migration on `learnnest` (`node server/scripts/migrateSyllabusV2.js`)**: **PASS** — `ok: true`, `0` duplicates, `0` courses/subjects/batches currently in `learnnest` to migrate, all 3 collated unique indexes confirmed (`kept`).
- **Client production build (`npm --prefix client run build`)**: **PASS** — `1875` modules transformed (`30.92s` final rebuild after cache fixes), `0` raw hex matches outside `styles/index.css`.
- **Browser check (all 4 roles + opted-out student on `learnnest_test`, cleaned up: `2` enrollments, `1` batch, `2` subjects, `1` course, `2` activityLogs, `5` users deleted)**:
  - Admin draft → save → reload (survived!) → compare (`Added: 2`, `Sem 8 Batch A 2/20`) → publish (`v2`): **PASS** after fixing 2 cache issues (momentary `"No active draft"` flicker on save and `3x 404` refetch to `/syllabus/compare` after publish). Re-checked in browser: **PASS** — zero flicker, published cleanly to `v3 · Rev 5`, **0 `404` / `>= 400` requests** across all 50 logged requests.
  - Teacher, Parent, taking Student read-only syllabus (`v2`, `2` units, `3` topics, `10` est. classes, no draft controls): **PASS**.
  - Opted-out Student (`subjectIds: ['Big Data Tools']`) blocked at `/syllabus/:dmdwId` (`HTTP 403`, `Syllabus unavailable`): **PASS**.
  - Light & Dark themes and `360px` mobile width (`0` horizontal overflow): **PASS**.

## 6. Not done, known issues, assumptions
- Prompt 2.3 (timetable, calendar, lectures, syllabus sync & forecast) is specified in `docs/6_Syllabus_Sync_Rules.md` and intentionally not built yet.
- Prompt 2.4 (teacher leave and substitutes) is not started.
- `RAZORPAY_WEBHOOK_SECRET` in `server/.env` is still `<SET_LATER>` (needed before Section 3.2).

## 7. Manual steps for you
1. None required for 2.2 — migration has already run on `learnnest`, tests/build/real PDF extraction/4-role browser check all passed, and `learnnest_test` is cleaned up.
2. Note: if your ISP continues rotating IPv4 (`152.59.55.x`), allowing `152.59.55.0/24` in MongoDB Atlas Network Access avoids repeated `SSL alert number 80` pauses.
3. Ready for **Section 2, Prompt 2.3** (timetable, calendar, lectures, syllabus sync & forecast) whenever you say.
