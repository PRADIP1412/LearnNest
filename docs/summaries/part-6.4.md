# Part 6.4 Summary — Content Library Import, Course Medium, Unit PDFs, Subject Books & DB-Scoped Cloudinary

**Date:** 2026-12-28  
**Status:** Done (code, full 1,268-PDF library import into `learnnest`, and full 22/22 server test suite complete)

## What Was Built

### Step 0 — Baseline & Git Hygiene
- Added `content/` to `.gitignore`.
- Full server test suite baseline passed in one run: **21/21 files, 104/104 tests** (`617.49s`).

### Step 1 — Library Inspection Summary
- `content/FILE_INDEX.csv`: **1,268 rows / 1,268 files on disk**, **32 courses** (`Std 1–10` × 2 mediums; `Std 11–12` × 3 streams × 2 mediums), **212 subjects**, **1,056 unit PDFs** (`131.04 MB`), **212 subject books** (`70.43 MB`), total **`201.47 MB` (`0.20 GB`)**.
- `0` missing, `0` extra, `0` duplicate CSV rows, `0` duplicate SHA-256 hashes, `0` empty, `0` corrupt headers, `0` non-standard unit filenames.
- Largest file: `0.51 MB` — `0` files over Cloudinary Free's `10 MB` raw PDF limit.
- Sample PDF text inspection (`Skia/PDF m159` with hex glyph IDs + `/ToUnicode` CMaps): Gujarati text extracted with broken intra-word spaces/duplicated glyphs, so uniform `"Unit n"` unit titles + 1 starter topic `"Unit n"` (editable later) were used with zero new packages.

### Step 2 — Backend Changes
- **Course `medium` & migration:** Added `medium` (`English` | `Gujarati`, default `English`) to [Course.js](file:///c:/Users/Rohit%20Balani/Desktop/LUFFY/Pradip%20College/Sem%208/Mern%20Project/LearnNest/server/src/models/Course.js) with case-insensitive unique index `{ name: 1, stream: 1, medium: 1 }`. Ran [migrateCourseMedium.js](file:///c:/Users/Rohit%20Balani/Desktop/LUFFY/Pradip%20College/Sem%208/Mern%20Project/LearnNest/server/scripts/migrateCourseMedium.js) cleanly on both `learnnest` and `learnnest_test` (`droppedLegacy: true, backfilledMedium: 0, hasNewIndex: true`).
- **Gujarati & Hindi vowel marks:** Updated [academics.js](file:///c:/Users/Rohit%20Balani/Desktop/LUFFY/Pradip%20College/Sem%208/Mern%20Project/LearnNest/server/src/utils/academics.js) with NFC normalization and Unicode letter/mark support (`\p{L}\p{M}`).
- **Unit PDFs & Subject Books:** Added `file` on `units[]`/`draft.units[]` and `books[]` on [Subject.js](file:///c:/Users/Rohit%20Balani/Desktop/LUFFY/Pradip%20College/Sem%208/Mern%20Project/LearnNest/server/src/models/Subject.js), preserving `unit.file` through draft saves, publishes, merges, and splits (unmatched units with files are retained as `retired`). Added:
  - `GET /api/v1/subjects/:id/units/:unitId/file`
  - `GET /api/v1/subjects/:id/books/:bookId/file`
  - `POST /api/v1/subjects/:id/books` *(admin)*
  - `DELETE /api/v1/subjects/:id/books/:bookId` *(admin)*
  - `purpose: "subject_book"` in `POST /api/v1/uploads/sign`
- **DB-scoped Cloudinary & orphan safety (Additions #1 & #2):** Updated [cloudinary.js](file:///c:/Users/Rohit%20Balani/Desktop/LUFFY/Pradip%20College/Sem%208/Mern%20Project/LearnNest/server/src/utils/cloudinary.js) and [studyFiles.service.js](file:///c:/Users/Rohit%20Balani/Desktop/LUFFY/Pradip%20College/Sem%208/Mern%20Project/LearnNest/server/src/services/studyFiles.service.js) to store new uploads under `learnnest/<dbName>/...`, keep legacy unprefixed `learnnest/...` files readable, and restrict orphan cleanup strictly to the active database's folder prefix. Updated [assignments.service.js](file:///c:/Users/Rohit%20Balani/Desktop/LUFFY/Pradip%20College/Sem%208/Mern%20Project/LearnNest/server/src/services/assignments.service.js) so orphan sweeps treat `syllabus.file`, `draft.sourceFile`, `units[].file`, `draft.units[].file`, and `books[].file` as referenced (also removed a duplicate `Subject` import caught when starting the dev server).
- **Dropdown scaling (Addition #4):** Updated [pagination.js](file:///c:/Users/Rohit%20Balani/Desktop/LUFFY/Pradip%20College/Sem%208/Mern%20Project/LearnNest/server/src/utils/pagination.js) so `parsePagination(query, { maxLimit })` supports up to `500` items for courses, subjects, and batches (keeping the default `MAX_LIMIT = 100` for other endpoints). Added `medium` and `standard` filters on courses/subjects/batches and hydrated `course.medium` on `/public/courses`.
- **Resumable import script (Addition #3):** Created [importLibrary.js](file:///c:/Users/Rohit%20Balani/Desktop/LUFFY/Pradip%20College/Sem%208/Mern%20Project/LearnNest/server/scripts/importLibrary.js) with `--dry-run`, `--medium=`, `--standard=`, `--subject=`, `--concurrency=`, `--limit=`, `--db=main|test`, SHA-256 skip, per-DB progress state (`tmp/import-state-<dbName>.json`), and preservation of admin edits & in-use topics. Fixed an `E11000` concurrency race in `ensureCourse`/`ensureSubject` using in-flight promise caching + duplicate-key fallback lookup.

### Step 2 — Frontend Changes
- Added `formatCourseLabel` and unit/book file helpers/mutations in [useAcademics.js](file:///c:/Users/Rohit%20Balani/Desktop/LUFFY/Pradip%20College/Sem%208/Mern%20Project/LearnNest/client/src/features/academics/api/useAcademics.js).
- [AcademicsPage.jsx](file:///c:/Users/Rohit%20Balani/Desktop/LUFFY/Pradip%20College/Sem%208/Mern%20Project/LearnNest/client/src/features/academics/pages/AcademicsPage.jsx): Course `Medium` selector (`English` | `Gujarati`), `Medium` badges, `Medium` + `Standard` filters, `bookCount` display, and `limit: 500` queries.
- [BatchesListPage.jsx](file:///c:/Users/Rohit%20Balani/Desktop/LUFFY/Pradip%20College/Sem%208/Mern%20Project/LearnNest/client/src/features/academics/pages/BatchesListPage.jsx) & [PublicAdmissionPage.jsx](file:///c:/Users/Rohit%20Balani/Desktop/LUFFY/Pradip%20College/Sem%208/Mern%20Project/LearnNest/client/src/features/comms/pages/PublicAdmissionPage.jsx): Medium filter/labels and `limit: 500` course fetches.
- [SubjectSyllabusPage.jsx](file:///c:/Users/Rohit%20Balani/Desktop/LUFFY/Pradip%20College/Sem%208/Mern%20Project/LearnNest/client/src/features/academics/pages/SubjectSyllabusPage.jsx) & [SyllabusViewPage.jsx](file:///c:/Users/Rohit%20Balani/Desktop/LUFFY/Pradip%20College/Sem%208/Mern%20Project/LearnNest/client/src/features/academics/pages/SyllabusViewPage.jsx): `Unit PDF` download button on each unit (`hasFile`), `Subject Books` section with short-lived PDF links (plus admin Add/Remove book modals with upload progress).
- [UserAcademicSections.jsx](file:///c:/Users/Rohit%20Balani/Desktop/LUFFY/Pradip%20College/Sem%208/Mern%20Project/LearnNest/client/src/features/users/components/UserAcademicSections.jsx): `limit: 500`, medium + standard filters, and course medium labels for teacher subject qualifications.
- Raised dropdown fetches from `50`/`100`/default to `limit: 500` across `BatchDetailPage`, `TeacherBatchesPage`, `ParentChildrenPage`, `AdminAttendancePage`, `ParentAttendancePage`, `AdminTicketsPage`, `AnnouncementsPage`, `DoubtsPage`, `AdminFeesPage`, `RecordedLecturesPage`, `CalendarPage`, `AssignmentsPage`, `MaterialsPage`, `PerformancePage`, `QuestionBankPage`, and `TestsListPage`.

## Real Verification Results

- **New test suite (`npm --prefix server test -- tests/libraryAndMedium.test.js`):** **PASS — 1/1 file, 5/5 tests** (`17.3s` tests, `21.57s` total)
  - Gujarati & Hindi vowel marks (matras) in names and unit/topic titles
  - Addition #1: DB-scoped Cloudinary folders, legacy unprefixed files still readable, orphan cleanup never deletes outside own DB prefix
  - Course medium uniqueness (`name + stream + medium`) + Addition #4: dropdowns return ALL 32 courses and 212 subjects filtered by medium/standard
  - Addition #2: unit PDFs & subject books access control, orphan cleanup treats them referenced, and publish/merge/split never loses a unit PDF
  - Addition #3: separate import progress state per DB, dry-run, filters, idempotent rerun & preserves admin edits
- **Client production build (`npm --prefix client run build`):** **PASS** (`11.22s`), **`HEX_CHECK=0`** across modified feature files.
- **4-role browser check (`http://localhost:5173` against `learnnest_test`, host-verified origin `http://localhost:5173`, `blocked_origins: none`):** **PASS** with zero console errors (only expected logged-out `GET /api/v1/me -> 401` on `/admission` and `/login`).
  - Public `/admission`: Preferred Course dropdown lists both `Std 10 64Demo · English` and `Std 10 64Demo · Gujarati`.
  - Admin: `/admin/academics` (medium badges, medium + standard filters, Gujarati rendering, Light/Dark themes, `360px` zero horizontal overflow), `/admin/subjects/:id/syllabus` (`Subject Books (1)` card, `Add Book PDF`, `Unit PDF` buttons), `/admin/batches` (medium filter & labels).
  - Teacher (`વિજ્ઞાન 64Demo`), Student (`Science 64Demo`, desktop & `360px`), and Parent (`Science 64Demo`): `/syllabus/:id` renders course medium, `Subject Books` card, and `Unit PDF` buttons cleanly.
  - Note: dummy demo PDF `publicId`s were not uploaded to Cloudinary during browser verification; download endpoints were covered by automated tests. Screenshots were withheld by host policy (`sensitive page`) so are not cited as host-verified.
  - Test demo records were cleaned up from `learnnest_test` and both dev servers were stopped.

## Pilot Import Results (`learnnest` — Std 10 Both Mediums)
- **Dry run (`--dry-run --standard="Std 10" --db=main`):** `rowsMatched: 98, coursesSeen: 2, subjectsSeen: 16, wouldUpload: 98, failed: []`
- **Std 10 English (`--medium=English --standard="Std 10" --db=main --concurrency=3`):** `rowsMatched: 49, coursesSeen: 1, coursesCreated: 0 (reused from earlier pre-fix partial run), subjectsSeen: 8, subjectsCreated: 7, unitsCreated: 41, booksCreated: 8, uploaded: 49, failed: []` (`22s`)
- **Std 10 Gujarati (`--medium=Gujarati --standard="Std 10" --db=main --concurrency=3`):** `rowsMatched: 49, coursesSeen: 1, coursesCreated: 1, subjectsSeen: 8, subjectsCreated: 8, unitsCreated: 41, booksCreated: 8, uploaded: 49, failed: []` (`23s`)
- **Idempotency rerun (`--medium=English --standard="Std 10" --db=main`):** `rowsMatched: 49, coursesCreated: 0, subjectsCreated: 0, unitsCreated: 0, booksCreated: 0, uploaded: 0, skippedUnchanged: 49, failed: []`
- **Cloudinary prefix:** `learnnest/learnnest/...`
- **State file:** `tmp/import-state-learnnest.json` (gitignored, separate per database)

## Full Library Import Results (`learnnest`)
- **Std 10 pilot (previous step):** `2` courses, `16` subjects, `82` unit PDFs, `16` subject books = `98` PDFs uploaded (`0` failed); idempotency rerun skipped `49/49` English files.
- **Remaining library import (`node server/scripts/importLibrary.js --db=main --concurrency=3`):** `10m42s`, exit `0`:
  - `rowsMatched`: `1,268`
  - `coursesSeen`: `32`, `coursesCreated`: `30` (reused 2 pilot courses)
  - `subjectsSeen`: `212`, `subjectsCreated`: `196` (reused 16 pilot subjects)
  - `unitsCreated`: `974`, `unitsSkippedExisting`: `0`
  - `booksCreated`: `196`, `booksSkippedExisting`: `0`
  - `uploaded`: `1,170`, `skippedUnchanged`: `98`, `failed`: `[]` (**0 failures, no retries needed**)
- **MongoDB `learnnest` vs `content/FILE_INDEX.csv`:**
  | Item | `FILE_INDEX.csv` | MongoDB `learnnest` | With PDF file |
  |---|---:|---:|---:|
  | Courses | `32` | `32` | — |
  | Subjects | `212` | `212` (`0` empty) | — |
  | Units | `1,056` | `1,056` | `1,056` |
  | Books | `212` | `212` | `212` |
  | Total PDFs | `1,268` | `1,268` | `1,268` |
- **Import state file:** `tmp/import-state-learnnest.json` (gitignored) tracks `1,268` files.
- **Cloudinary usage:**
  - Live Admin Search (`resource_type:raw AND folder:learnnest/learnnest*`): **`1,268` live raw assets**.
  - Daily usage API snapshot (`plan: Free`, `last_updated: 2026-12-27` — lags asynchronous ingestion of today's uploads): `credits: 0.2 / 25` (`0.8%`), `storage: 188,976,281 bytes` (`0.18` credits), `bandwidth: 9,155 bytes` (`0` credits), `transformations: 18` (`0.02` credits), `objects/resources: 155` (pre-import daily snapshot).
  - Media limits reported by API: `raw_max_size_bytes: 10,485,760` (`10 MB`), `image_max_size_bytes: 10,485,760` (`10 MB`), `video_max_size_bytes: 104,857,600` (`100 MB`).
  - Note: on-disk library totals `201.47 MB` (~`0.20` storage credits out of `25` monthly credits).

## Full Server Test Suite Verification (Post-6.4)
- **First full run (`npm --prefix server test`):** `19/22` files, `106/109` tests passed (`578.05s`). The **3 failures** were pre-6.4 assertions expecting unprefixed Cloudinary folders instead of DB-scoped `learnnest/learnnest_test/...`:
  - [auth.test.js](file:///c:/Users/Rohit%20Balani/Desktop/LUFFY/Pradip%20College/Sem%208/Mern%20Project/LearnNest/server/tests/auth.test.js): updated expected avatar folder to `learnnest/learnnest_test/avatars/${user._id}`.
  - [users.test.js](file:///c:/Users/Rohit%20Balani/Desktop/LUFFY/Pradip%20College/Sem%208/Mern%20Project/LearnNest/server/tests/users.test.js): updated expected document folder to `learnnest/learnnest_test/documents/${student._id}`.
  - [studyAndAssignments.test.js](file:///c:/Users/Rohit%20Balani/Desktop/LUFFY/Pradip%20College/Sem%208/Mern%20Project/LearnNest/server/tests/studyAndAssignments.test.js): updated orphan cleanup test to verify DB-scoped `learnnest/learnnest_test/study/.../orphan_old.pdf` is deleted while legacy unprefixed `learnnest/study/.../legacy_orphan.pdf` is kept safe.
- **Final full single run (`npm --prefix server test`):** **PASS — `22/22` files, `109/109` tests** (`589.30s`).

## Open / Next
- Ready for Section 7 when approved (not started).
- Deleted `docs/sample-syllabus.pdf` was left untouched per user confirmation.
- Reminder: MongoDB Atlas network access is temporarily open to `0.0.0.0/0` — tighten before production deploy (Section 8).
