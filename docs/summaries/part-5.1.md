# Part 5.1 Summary — Study Material & Assignments (G1, G2)

## 1. Features done (IDs)
- **Step 0 — Baseline Full Suite**: `15/15` test files, `84/84` tests passed in one single run (`437.13s`) before any 5.1 changes.
- **Safe Private File Uploads (`PDF`, `JPG`, `PNG`, `DOCX`, `PPTX`)**:
  - Max `10 MB` per file, max `5` files per item, stored as Cloudinary private assets (`type: 'authenticated'`).
  - **Header-only server-side real type verification (Addition #6):** downloads bytes from Cloudinary and inspects magic bytes (PDF, JPEG, PNG) or parses ZIP Central Directory / Local File Header filenames **without extracting** (prevents zip bombs). Rejects spoofed extensions and macro-enabled Office files (`vbaProject.bin`, `.docm`, `.pptm`).
  - **Short-lived expiring links:** `private_download_url` with `10m` TTL and sanitized download filenames (`sanitizeDownloadFilename`).
  - **Cleanup only after successful save:** removed files are deleted from Cloudinary only after the DB save succeeds.
  - **Orphan upload cleanup sweep (Addition #5):** `runOrphanUploadCleanupSweep` (daily cron at `03:30`, skipped in `NODE_ENV=test`) deletes unreferenced files under `learnnest/study/` and `learnnest/submissions/` older than `24h`.
- **G1 — Study Materials (`materials`)**:
  - Notes, formula sheets, and PYQs linked to one or more batches, a subject, and optional unit/topic.
  - Teacher manages only subjects they currently teach; only the uploader or admin can edit or hide (`hidden: true`).
  - Same access rules as Recorded Lectures: active batch includes materials added before joining; old batch (`[from, to)`) stays viewable; archived batch/subject remains viewable; parents get `403` (and no `Materials` nav link).
  - Eligible students are notified once per material.
- **G2 — Assignments (`assignments`) & Submissions (`submissions`)**:
  - **Multi-batch creation:** creates one assignment per batch inside a single all-or-nothing transaction.
  - **Deadlines & marks (Additions #3, #7):** requires a future deadline; extendable (never moved into the past). Extending recalculates `isLate` on all existing submissions and clears `reminderSentAt` so the 24h reminder can fire again. `maxMarks > 0`, `marks >= 0 && <= maxMarks`, finite, at most `2` decimal places; `maxMarks` cannot drop below already graded marks.
  - **Required vs Optional & transfer history (Addition #2):** required only for students enrolled in the batch taking the subject; late joiners see older assignments as `Optional` (never `Missing`). Students who left or transferred can still view old work, but **cannot submit or replace** (`403 NOT_ENROLLED_IN_BATCH`).
  - **Teacher reassignment & substitutes (Addition #4):** dynamically checked against `batch.teaching` — when the subject teacher changes, the new teacher manages and grades while the old teacher loses access (`403`). Substitutes get **no** access (`403`).
  - **Submissions & concurrency (Addition #1):** one submission per student, replaceable until graded; `isLate` set by server clock. Replacing increments `revision`, so grading a stale version returns `409 REVISION_CONFLICT`. Teacher can return a submission for resubmission. Student + linked parents receive notifications on grade, grade change, and return.
  - **Archive vs delete:** assignments with existing submissions cannot be deleted (`409 HAS_SUBMISSIONS_ARCHIVE_INSTEAD`) — they can only be archived.
  - **24-hour reminder job:** hourly cron (`15 * * * *`, skipped in `NODE_ENV=test`) sends one reminder within `24h` of deadline to required students who have not submitted.
  - **Role visibility:** students see only their own submission; parents see their child's status, marks, and feedback only (never classmates, no submit/upload button).
- **UI (Addition #8)**:
  - `StudyFileUploader` shows live per-file XHR upload progress (`0%–100%`) and keeps the form and previously uploaded files intact if an upload fails.
  - Teacher/Admin: Materials manager (create, edit, hide) and Assignments list + detail with filter tabs (`All`, `Submitted`, `Late`, `Missing`, `Graded`) and quick grading (`marks`, `feedback`, `Save`, `Return for resubmission`).
  - Student & Parent views in Calm Study Desk tokens across Light & Dark themes and `360px` width.

## 2. Files added or changed
### Server (`server/`)
- New models: `src/models/Material.js`, `src/models/Assignment.js`, `src/models/Submission.js`.
- New utils/services: `src/utils/zipCheck.js`, `src/services/studyFiles.service.js`, `src/services/materials.service.js`, `src/services/assignments.service.js`.
- New job: `src/jobs/studyReminders.job.js`.
- New routes: `src/modules/materials/materials.routes.js`, `src/modules/assignments/assignments.routes.js`, `src/modules/submissions/submissions.routes.js`.
- Updated: `src/modules/uploads/uploads.validation.js`, `src/modules/uploads/uploads.service.js`, `src/app.js`, `src/server.js`.
- New test: `tests/studyAndAssignments.test.js` (`3` tests).

### Client (`client/`)
- New feature (`src/features/study/`): `api/useStudy.js`, `components/StudyFileUploader.jsx`, `pages/MaterialsPage.jsx`, `pages/AssignmentsPage.jsx`, `pages/AssignmentDetailPage.jsx`.
- Updated: `src/app/router.jsx`, `src/app/layouts/AdminLayout.jsx`, `src/app/layouts/TeacherLayout.jsx`, `src/app/layouts/StudentLayout.jsx`, `src/app/layouts/ParentLayout.jsx`.

### Docs
- Updated: `docs/2 - Database_Design.md`, `docs/3 - API_List.md`, `docs/5 - LearnNest_Roadmap.md` (Section 5 → `In progress (5.1 done; 5.2, 5.3 not started)`).
- Created: `docs/summaries/part-5.1.md`.

## 3. Endpoints built (under `/api/v1`)
- `POST /uploads/sign` *(extended for `study_file` and `submission_file`)*
- `GET /materials`, `POST /materials`, `PATCH /materials/:id`, `DELETE /materials/:id`, `GET /materials/:id/files/:fileIndex`
- `GET /assignments`, `POST /assignments`, `GET /assignments/:id`, `PATCH /assignments/:id`, `DELETE /assignments/:id`, `POST /assignments/:id/archive`
- `GET /assignments/:id/files/:fileIndex`, `GET /assignments/:id/submissions`, `PUT /assignments/:id/submission`
- `PATCH /submissions/:id`, `POST /submissions/:id/return`, `GET /submissions/:id/files/:fileIndex`

## 4. Collections and fields used
- **`materials`** *(new)*: `batchIds`, `subjectId`, `unitId`, `topicId`, `kind`, `title`, `description`, `files[]`, `uploadedBy`, `createdDate`, `hidden`, `hiddenAt`, `hiddenBy`.
- **`assignments`** *(new)*: `batchId`, `subjectId`, `teacherId`, `title`, `instructions`, `files[]`, `dueAt`, `maxMarks`, `status`, `createdDate`, `reminderSentAt`, `archivedAt`, `archivedBy`.
- **`submissions`** *(new)*: `assignmentId`, `studentId`, `files[]`, `note`, `submittedAt`, `isLate`, `marks`, `feedback`, `gradedBy`, `gradedAt`, `returnedAt`, `returnNote`, `revision`.

## 5. Tests run, with real results
- **Step 0 full server suite (`task-2181`)**: **PASS** — `15/15` files, `84/84` tests passed in one single run (`437.13s`).
- **`server/tests/studyAndAssignments.test.js` (`task-2264`)**: **PASS** — `3/3` tests passed (`25.51s`):
  1. Pure checks: detects real PDF/JPG/PNG/DOCX/PPTX without extraction, rejects macros/spoofs (#6), sanitizes filenames (#6), checks max 2 decimal marks (#7).
  2. Material access (active incl. before join, old `[from, to)`, archived viewable, parent `403`), uploader/admin edit/hide, cleanup-after-save & one-time notices.
  3. Multi-batch all-or-nothing, teacher reassign (#4), substitute `403`, late joiner `Optional`, left-batch read-only (#2), replace revision `409` (#1), extend recalc late + reminder (#3), marks validation (#7), archive vs delete, and orphan upload cleanup (#5).
  - *Fixes during verification:* adjusted two test assertions (`sanitizeDownloadFilename` trailing `_` trim; `orphan_new.pdf` timestamp relative to real clock) and fixed the test mock `listResources` to filter by `resourceType` so the mock does not return the same `'raw'` resource for both `'raw'` and `'image'`.
- **Real 5-type Cloudinary upload check (`verify-real-5-files.mjs`, `task-2270`)**: **PASS** — `5/5` types uploaded privately (`type: 'authenticated'`), magic-byte/ZIP-header verified, downloaded via expiring signed URL (`HTTP 200`), and deleted cleanly (`deleted: true`):
  - `PDF`: `application/pdf`, `HTTP 200`, `deleted: true`
  - `JPG`: `image/jpeg`, `HTTP 200`, `deleted: true` *(first run failed HTTP 400 due to an incomplete synthetic JPEG stub in the scratch script; replaced with a real 16×16 JPEG and re-verified)*
  - `PNG`: `image/png`, `HTTP 200`, `deleted: true`
  - `DOCX`: `application/vnd.openxmlformats-officedocument.wordprocessingml.document`, `HTTP 200`, `deleted: true`
  - `PPTX`: `application/vnd.openxmlformats-officedocument.presentationml.presentation`, `HTTP 200`, `deleted: true`
- **Client production build (`task-2232`)**: **PASS** — `1953` modules transformed (`25.37s`), `HEX_MATCHES=0` across `client/src/features/study/`.
- **Browser check (all 4 roles on `learnnest_test`, desktop `1280×800` + mobile `360×800`, Light & Dark)**: **PASS** — `0` console errors, `0` unexpected HTTP `4xx/5xx`, `0` horizontal overflow (`wideCount = 0` via `boundingBox()` checks):
  - **Student (`b51_student`)**: `/student/materials` renders `Unit 1 Summary Notes` + download button; `/student/assignments` renders `Clustering Lab 1` (`Graded`, `22.5/25`); `/assignments/:id` shows `Clean solution!` & `riya-lab1.pdf`. `360×800` Dark overflow `width = 360 <= 360`.
  - **Parent (`b51_parent`)**: no `Materials` nav link; `/parent/assignments` & `/assignments/:id` show Riya's `Graded`, `22.5/25`, `Clean solution!`, NO classmates (`Dev Patel` absent), NO submit button; `/student/materials` redirects to `/parent`. `360×800` Dark overflow `width = 360 <= 360`.
  - **Teacher (`b51_teacher`)**: `/teacher/materials` shows `Unit 1 Summary Notes`, `Add Material` modal (with uploader, closed without submit), `Hide material`; `/teacher/assignments` shows `Submissions: 1 · Graded: 1 · Late: 0`; `/assignments/:id` shows filters (`All`, `Submitted`, `Late`, `Missing`, `Graded`), `Riya Shah` (`22.5`, `Graded`), `Dev Patel` (`Missing`), and quick grading controls. `360×800` Light & Dark `width = 345`, `maxRight = 329 <= 360`.
  - **Admin (`b51_admin`)**: `/admin/materials` and `/admin/assignments` render cleanly. `360×800` Light & Dark `width = 360`, `maxRight = 344 <= 360`.
  - *Note:* Did not click Download on the seeded dummy record (`learnnest/study/demo/unit1.pdf`) since it is a DB placeholder not uploaded to Cloudinary; real signed download URLs were verified in the 5-type Cloudinary check above.
- **Cleanup (`cleanup-browser-51.mjs` on `learnnest_test`)**: **PASS** — deleted `submissions: 1`, `assignments: 1`, `materials: 1`, `enrollments: 2`, `batches: 1`, `subjects: 1`, `courses: 1`, `notifications: 0`, `activityLogs: 0`, `users: 5`. Both temporary server daemons stopped.
- **Git secrets check**: only `client/.env.example` and `server/.env.example` tracked.

## 6. Not done, known issues, assumptions
- Full `16`-file server suite was **not** re-run as a single invocation after 5.1 edits (`15/15` `84/84` passed in Step 0 before 5.1 edits; `studyAndAssignments.test.js` `3/3` passed after 5.1 edits).
- **Section 5.1 is complete.** Sections 5.2 (question bank & tests) and 5.3 are not started.

## 7. Manual steps for you
1. Tighten MongoDB Atlas Network Access (remove `0.0.0.0/0`) before production deployment in Section 8.
2. Ready for **Section 5, Prompt 5.2** whenever you say.
