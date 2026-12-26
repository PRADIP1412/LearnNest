# Part 5.2 Summary — Question Bank, CSV Import, Tests & Saved Questions (G3, G4, G5, G7)

## 1. Features done (IDs)
- **Step 0 — Baseline Full Suite**: `16/16` test files, `87/87` tests passed in one single run (`443.04s`) before any 5.2 code edits.
- **G3 & G4 — Question Bank (`questions`) & CSV Import**:
  - `single`, `multiple`, and `truefalse` questions linked to `subjectId` and `topicId` (2–6 options; `truefalse` fixed to 2), unique case-insensitive options, explanation, difficulty (`easy|medium|hard`), optional private image (JPG/PNG up to `5 MB`, magic-byte verified, `learnnest/questions/<userId>`).
  - **Access (Confirmation #3):** Admin and teachers of that subject in **active `batch.teaching` only**. Students and parents strictly receive `403`.
  - **Editing used questions (Confirmation #2):** edits **in place** while only unpublished draft tests reference it; **retires old question and creates a new copy in a transaction** once any **published test OR attempt** uses it. Shared images are preserved and never deleted while referenced by a retired copy.
  - **Syllabus integration:** registered `questions` checker in `syllabusUsage.service.js`.
  - **CSV Import (`csv-parse`):** template download (`GET /questions/template`), `preview` and `commit` modes, **500-row hard limit**, RFC-4180 parsing (BOM, quoted commas/newlines), row-wise validation errors, and duplicate detection both **within the CSV** and **against existing active DB questions**.
  - **Long-test image links:** authorized endpoints `GET /questions/:id/image` (staff) and `GET /tests/:id/questions/:questionId/image` (active attempt or post-close review) issue fresh `15m` signed URLs; `QuestionImage` auto-refreshes once on `<img>` `onError`.
  - **Orphan sweep:** `runOrphanUploadCleanupSweep` extended to cover `learnnest/questions/`.
- **G5 — Tests (`tests`), Attempts (`attempts`), Grading & Regrade**:
  - Multi-batch draft→publish tests (`kind: 'test'`; schema keeps enum ready for `5.3`/`6.1`). Duration must fit inside `opensAt..closesAt`.
  - **Correction #4:** a published test with **zero attempts** can be edited or unpublished, notifying eligible active students each time (deduped via `editVersion`).
  - **Lock & extend (Correction #1):** once any attempt exists, test is locked (`409 TEST_LOCKED_HAS_ATTEMPTS`) except extending `closesAt` **strictly before it has passed** (`409 TEST_ALREADY_CLOSED` once closed). Extending also updates `deadlineAt = min(startedAt + durationMin, newClosesAt)` on active unexpired `in_progress` attempts.
  - **One attempt & server deadline:** `deadlineAt = min(startedAt + durationMin, closesAt)`. Shuffle order (questions + options) stored once per attempt and preserved across refreshes/device switches.
  - **Resume & out-of-order autosave (Correction #2):** `POST /tests/:id/attempts` and `GET /attempts/:id` return exact per-question `clientSeq` so resumed sessions and second devices hydrate sequence numbers before saving. Atomic `$elemMatch` + `arrayFilters` conditional update ensures stale `clientSeq` writes return `modifiedCount: 0` without overwriting newer answers or touching `updatedAt`.
  - **5-second grace window (Correction #3):** autosave and manual submit accept in-flight requests up to `5s` after `deadlineAt`; requests after `deadlineAt + 5s` auto-submit without applying late answers. Lazy auto-submit runs on every read/write plus a 1-minute cron sweep (skipped in `NODE_ENV=test`). Repeat submit is idempotent.
  - **Late joiners & left students (Correction #5):** students joining after `opensAt` see the test as `Optional` (never `Missed`). Students transferred/withdrawn **cannot start** a new test (`403`), but **may finish** an existing `in_progress` attempt.
  - **Exact integer-hundredths scoring:** zero floating-point errors (`Math.round(v * 100)`). `single`/`truefalse` exact match, `multiple` exact set match (no partial credit), unanswered `0`, negative marks capped at the question's marks, total floored at `0`. Stores `topicId` + `isCorrect` per answer for Section 6 revision loop.
  - **Wrong key / voiding & regrade (Confirmation #1):** `POST /tests/:id/regrade` keeps `questionId` stable on `test.items[]`, supports `correct_key` (with optional bank retire+copy), `void`, and `unvoid`. Voided questions are excluded from `effectiveMaxMarks`; **if nothing is left (`effectiveMaxMarks === 0`), attempts show `"Not scored"` (`score: null`, `notScored: true`)**. Notifies **only students whose score changed** (deduped by `regradeVersion`).
- **G7 — Saved Questions (`bookmarks`, `kind: 'question'`) & Zero Cross-Test Leak (Correction #6)**:
  - Students can save questions **only** from completed, closed tests. Private per user; parents `403`.
  - Shared helper `getQuestionIdsInOpenTestsForStudent()` prevents answer/explanation leaks across **review**, **saved questions/bookmarks**, **question bank**, and **question images** whenever the same question also appears in another still-open test eligible for that student.
- **UI (Calm Study Desk tokens, Light & Dark, `360px`)**:
  - Teacher/Admin: Question Bank (filters, Add/Edit modal, private image uploader with progress, used-question notice, CSV import modal), Tests list (create draft, publish, unpublish, extend close, lock badge), and Results (student statuses, question-wise accuracy, Fix Key / Void & Regrade modal).
  - Student: Tests list (`Available`, `In progress`, `Completed`, `Optional`, `Missed`), clean **one-question-per-screen** Test Player (server-synced countdown timer, autosave status, `Mark for review`, `Clear`, `Prev`, `Next`, `Submit` confirmation with counts, collapsible palette drawer on `360px`, words + legend not colour alone), Post-close Review with Save button, and Saved Questions page.
  - Parent: Tests list showing child's status and scores only (no answers before close, no classmates, no start/submit).

## 2. Files added or changed
### Server (`server/`)
- Installed: `csv-parse` (`package.json`, `package-lock.json`).
- New models: `src/models/Question.js`, `src/models/Test.js`, `src/models/Attempt.js`.
- New services: `src/services/questions.service.js`, `src/services/tests.service.js`.
- New routes: `src/modules/questions/questions.routes.js`, `src/modules/tests/tests.routes.js`, `src/modules/attempts/attempts.routes.js`.
- Updated: `src/services/studyFiles.service.js` (`question_image` scope, JPG/PNG `<= 5 MB`, `learnnest/questions/` cleanup), `src/services/assignments.service.js` (orphan sweep includes `Question.image.publicId`), `src/services/bookmarks.service.js` (G7 + Correction #6), `src/modules/uploads/uploads.validation.js`, `src/modules/uploads/uploads.service.js`, `src/jobs/studyReminders.job.js` (1-min auto-submit cron), `src/app.js` (routes + `questions` syllabus usage checker).
- New test: `tests/questionsAndTests.test.js` (`3` tests).

### Client (`client/`)
- New feature (`src/features/tests/`): `api/useTests.js`, `components/QuestionImage.jsx`, `pages/QuestionBankPage.jsx`, `pages/TestsListPage.jsx`, `pages/TestPlayerPage.jsx`, `pages/TestReviewPage.jsx`, `pages/TestResultsPage.jsx`, `pages/SavedQuestionsPage.jsx`.
- Updated: `src/app/router.jsx`, `src/app/layouts/AdminLayout.jsx`, `src/app/layouts/TeacherLayout.jsx`, `src/app/layouts/StudentLayout.jsx`, `src/app/layouts/ParentLayout.jsx`.

### Docs
- Updated: `docs/2 - Database_Design.md`, `docs/3 - API_List.md`, `docs/5 - LearnNest_Roadmap.md` (Section 5 → `In progress (5.1, 5.2 done; 5.3 not started)`).
- Created: `docs/summaries/part-5.2.md`.

## 3. Endpoints built (under `/api/v1`)
- `POST /uploads/sign` *(extended for `question_image`)*
- `GET /questions/template`, `POST /questions/import`
- `GET /questions`, `POST /questions`, `PATCH /questions/:id`, `DELETE /questions/:id`, `GET /questions/:id/image` *(T active `batch.teaching`, A; S/P `403`)*
- `GET /tests`, `POST /tests`, `GET /tests/:id`, `PATCH /tests/:id`, `POST /tests/:id/publish`
- `GET /tests/:id/questions/:questionId/image`, `GET /tests/:id/results`, `POST /tests/:id/regrade`
- `POST /tests/:id/attempts`, `GET /attempts/:id`, `PATCH /attempts/:id`, `POST /attempts/:id/submit`
- `GET/POST/DELETE /bookmarks` *(extended for `kind: 'question'` with closed-test + open-test leak checks)*

## 4. Collections and fields used
- **`questions`** *(new)*: `subjectId`, `topicId`, `type`, `text`, `normalizedText`, `image`, `options [{ _id, text }]`, `correct [optionId]`, `status`, `explanation`, `difficulty`, `source`, `approved`, `replacesQuestionId`, `createdBy`.
- **`tests`** *(new)*: `kind`, `title`, `batchIds`, `subjectId`, `date`, `studentId`, `items [{ questionId, marks, voided, voidReason, correctedCorrect, correctedAt, correctedBy, correctionNote }]`, `maxMarks`, `originalMaxMarks`, `opensAt`, `closesAt`, `durationMin`, `negativeMarks`, `shuffle`, `published`, `editVersion`, `regradeVersion`, `createdBy`.
- **`attempts`** *(new)*: `testId`, `studentId`, `batchId`, `status`, `startedAt`, `deadlineAt`, `submittedAt`, `score`, `notScored`, `questionOrder`, `optionOrders`, `answers [{ questionId, topicId, selected, markedForReview, clientSeq, isCorrect, marks }]`.
- **`bookmarks`**: reused for `kind: 'question'`.

## 5. Tests run, with real results
- **Step 0 full server suite (`task-2327`)**: **PASS** — `16/16` files, `87/87` tests passed in one single run (`443.04s`).
- **`server/tests/questionsAndTests.test.js` (`task-2441`)**: **PASS** — `3/3` tests passed (`35.80s`):
  1. Pure scoring: exact integer hundredths (`0.33 + 0.33 + 0.34 = 1`), exact-match multiple, negative cap, floor at `0`, voided & all-voided `notScored: true` (#1).
  2. Question bank: active `batch.teaching` scope (#3), student `403`, draft in-place vs published retire+copy (#2), shared image preserved on copy, CSV template/preview/commit/duplicates/errors, and `501`-row rejection.
  3. Full lifecycle: window validation, unpublish/edit notices (#4), extend before close only (#1), shuffle stability + `clientSeq` resume (#2), out-of-order stale save ignored, `+4s` grace accepted / `+6s` rejected & auto-submitted (#3), double-submit idempotent, left-student finish (#5), late joiner `Optional`, wrong-key regrade + changed-score-only notice, and cross-test zero-leak on review & saved questions (#6).
  - *Bug caught & fixed by tests:* `autosaveAttempt` initially put `clientSeq < incomingSeq` only in `arrayFilters`, causing MongoDB `timestamps: true` to bump `updatedAt` (`modifiedCount: 1`) on stale writes. Moved `$elemMatch` into the query filter so stale writes truly return `modifiedCount: 0`.
- **Real private `question_image` Cloudinary check (`verify-real-question-image.mjs`)**: **PASS** — `folderPrefix: true`, `verifiedMime: image/png`, `fetchHttp: 200`, `ttlSec: 900`, `deleted: true`.
- **Client production build (`task-2428` + post-fix rebuild `task-2476`)**: **PASS** — `1961` modules (`37.69s`), `0` raw hex colors across `client/src/features/tests/`.
- **Browser check (all 4 roles on `learnnest_test`, desktop `1280×800` + mobile `360×800`, Light & Dark)**:
  - *First run caught 2 frontend bugs (fixed immediately):*
    1. `QuestionBankPage.jsx` & `TestsListPage.jsx` read `subjectsQ.data?.items` / `batchesQ.data?.items` instead of `.subjects` / `.batches` (`TypeError: subjects.map is not a function`).
    2. `client/src/features/tests/pages/*.jsx` called `toast.success()` / `toast.error()` instead of `toast({ tone, message })` (`TypeError: toast.error is not a function`).
    3. Added `pb-24 lg:pb-6` on `TestPlayerPage.jsx` so bottom action buttons always clear the mobile bottom nav.
  - *Re-verification (`e6c30463` — Student, Parent, Teacher, Admin):* **PASS** — `0` console errors, `0` unexpected HTTP `4xx/5xx`, `0` horizontal overflow (`overflowCount = 0` on every checked page in Light & Dark at `360×800`):
    - **Student (`b52_student`)**: `/student/tests` (`Available`, `Completed`, `2 / 2`), `/tests/:closedId/review` (`Save` → `Saved`), `/student/saved-questions` (`Remove` shows green toast with `0` console errors), `/tests/:openId/take` (1 question/screen, `30:00` timer, `All changes saved`, persistence across refresh, `Palette` mobile drawer, `Submit` modal counts, score `4 / 6` with answers locked until close), `/teacher/questions` redirected to `/student`.
    - **Parent (`b52_parent`)**: nav has `Tests` only (no `Question Bank` / `Saved Questions`), `/parent/tests` shows child scores without `Review Answers` while open and without `Start Test`.
    - **Teacher (`b52_teacher`)**: `/teacher/questions` (4 questions, `Used (edit creates copy)` badges, `Import CSV` & `Add Question` modals), `/teacher/tests` (`Locked`, `Extend Close`, `Results`, `New Test` modal with populated `Subject` & `Batches`), `/tests/:openId/results` (`Riya Shah`, `Submitted`, `4 / 6`, question accuracy, `Fix Key / Void` modal).
    - **Admin (`b52_admin`)**: `/admin/questions` & `/admin/tests` render cleanly (`Import CSV` & `Add Question` dropdowns populated).
- **Cleanup (`cleanup-browser-52.mjs` on `learnnest_test`)**: **PASS** — deleted `bookmarks: 0`, `attempts: 2`, `tests: 2`, `questions: 4`, `enrollments: 1`, `batches: 1`, `subjects: 1`, `courses: 1`, `notifications: 0`, `activityLogs: 0`, `users: 4`. Both temporary server daemons stopped.
- **Git secrets check**: only `client/.env.example` and `server/.env.example` tracked.

## 6. Not done, known issues, assumptions
- Full `17`-file server suite was **not** re-run as a single invocation after 5.2 edits (`16/16` `87/87` passed in Step 0 before edits; `questionsAndTests.test.js` `3/3` passed after edits).
- **Section 5.2 is complete.** Section **5.3** (daily quiz, DPP, rank/leaderboard, streaks, offline marks) is not started.

## 7. Manual steps for you
1. Tighten MongoDB Atlas Network Access (remove `0.0.0.0/0`) before production deployment in Section 8.
2. Ready for **Section 5, Prompt 5.3** whenever you say.
