# Section 9.4 Summary — FE5: Descriptive, Numerical, Fill-in-the-Blank & Section-Wise Exams

Branch: `enhancements` (never merged into `master`; no deployment; no new npm packages).

## What Was Built

### 1. New Question Types & Pure Grading Helpers
- Added `server/src/utils/questionTypes.js`:
  - **Numerical (`numerical`)**: exact `BigInt` scaled decimal parsing and comparison (`10^6` scale, max 20 chars, up to 6 decimal places, optional leading `-`). Zero floating-point rounding errors. Incomplete or invalid inputs (e.g. `"-"`, `"3."`, `"abc"`) are accepted during autosave and scored as unanswered (`0`, no negative marks) on submit.
  - **Fill-in-the-blank (`fillblank`)**: Unicode NFC normalization with collapsed whitespace, safe for English, Gujarati, and Hindi (preserves matras and ZWJ/ZWNJ joiners). Configurable `caseSensitive`. Blank input scores as unanswered (`0`, no negative marks).
  - **Descriptive (`descriptive`)**: plain-text answers with configurable `maxLength` (`100–5000`, default `2000`) and private `modelAnswer` (`select: false`). Blank trimmed answers auto-score `0` (`needsManualGrading: false`, displayed as `"Blank — 0"`). Negative marks never apply. Correctness mapping: full marks → `true`, strictly below half → `false` (counts as wrong in Revision Loop), half up to below full → `null`.
- Updated `Question`, `Test`, and `Attempt` models with new fields (`numericalAnswer`, `numericalTolerance`, `acceptedAnswers`, `caseSensitive`, `modelAnswer`, `maxLength`, `sections`, `items[].sectionId`, regrade overrides, `numericAnswer`, `textAnswer`, `needsManualGrading`, `manualFeedback`, `gradedBy`, `gradedAt`, `gradingStatus`, `gradingRevision`).
- No new collections were added (`ensureIndexes.js` was not run against the production `learnnest` database).

### 2. Question Bank, CSV Import & Server Guards
- `questions.service.js` validates, serializes, and preserves all new fields (including `modelAnswer` via `.select('+modelAnswer')`) during retire-and-copy on used questions and `alsoUpdateBank` regrades.
- CSV import supports both legacy 12-column MCQ CSVs and new 18-column CSVs (`single`, `multiple`, `truefalse`, `numerical`, `fillblank`, `descriptive`; accepts both `tolerance` and `numericalTolerance` headers).
- Server strictly blocks `descriptive` questions in `POST /tests` (`kind: 'dpp'|'daily'`), `POST /tests/daily`, `POST /tests/dpp/from-today`, automatic daily quizzes, `POST /revision/quiz`, and `POST /revision/dpp`, while allowing `numerical` and `fillblank`.

### 3. Sectioned Exams, Manual Marking & Concurrency
- Optional named, ordered `sections` on tests; shuffling runs inside each section; section-wise `maxMarks` (and `earnedMarks` post-close on review) are returned without section timers.
- Every submit path (manual submit, lazy auto-submit on read, cron sweep, and competition finalise auto-submit) runs through `gradeAttemptPure` and sets `gradingStatus: 'pending'` and `score: null` whenever any non-blank descriptive answer awaits marking.
- Added `GET /tests/:id/manual-grading` and `PATCH /attempts/:id/manual-grade`:
  - Teachers see and mark only attempts from batches where they currently teach `test.subjectId`. Admins see all.
  - Manual marking opens only after `test.closesAt` (`409 TEST_STILL_OPEN`).
  - Manual grading, regrade, and void share `gradingRevision` atomically (`409 GRADING_REVISION_CONFLICT`).
  - Regrade supports `correct_key` for `numerical` and `fillblank` and rejects `correct_key` for `descriptive` (`400 DESCRIPTIVE_NO_KEY`).
  - Completing manual marking (or updating a completed score) sends `test_graded` / `test_score_updated` notifications to the student and linked parents.

### 4. Downstream Suppression & Privacy
- Zero leak of `numericalAnswer`, `numericalTolerance`, `acceptedAnswers`, `caseSensitive`, `modelAnswer`, and `explanation` during open attempts and in saved bookmarks whenever a question appears in another open test.
- While any attempt in a test has `gradingStatus === 'pending'`:
  - Test results suppress ranks, average, highest, and lowest (`hasPendingMarking: true`).
  - Performance Assessment and Daily Quiz leaderboards exclude the test.
  - XP, badges, and Revision Loop ignore pending attempts.
  - Academic History and Performance reports/CSV show `marking_pending` with null score.
  - Competition finalise returns `409 COMPETITION_NOT_READY`.

### 5. Client UI & Score-Display Audit
- Updated `QuestionBankPage`, `TestsListPage` (optional sections builder + `kind` selector + `marking_pending` badge fix), `TestPlayerPage` (sectioned palette, numerical format hint, incomplete numerical typing, Gujarati fill-in-the-blank, descriptive character counter), `TestResultsPage` (manual marking panel, section summaries, regrade controls, `Marking pending` states), `TestReviewPage` (section-wise scores, feedback, model/accepted answers, `Marking pending` banner), and `SavedQuestionsPage`.
- Audited and updated `ParentDashboardPage`, `AcademicHistoryPanel`, and `ReportsPage` so pending attempts never display as `0`, `null`, or `NaN`.
- Fixed `bookmarks.service.js` to select the new question fields (still masked when `withheld`).
- Fixed a real bug found during testing in `performance.service.js` (`attempts` → `finalizedAttempts`).

## Verification Results

### Automated Tests
- Full server test suite (`npm --prefix server test`, single run):
  - **30/30 test files passed**, **142/142 tests passed** (`652.77s`).
  - New file `server/tests/enhancements94.test.js`: **6/6 passed**, covering pure helpers, `gradeAttemptPure`, retire+copy preserving `modelAnswer`, 12-col & 18-col CSV import, server blocks for descriptive in DPP/daily/auto/revision (allowing numerical & fillblank), sectioned end-to-end flow (shuffle inside section, incomplete numerical, zero leak, manual + cron auto-submit, batch/subject teacher guard, pre-close 409, suppression across results/performance/XP/history/reports/competition finalise, concurrent manual grade vs manual grade and stale grade after regrade, notifications), and bookmarks zero-leak.
  - 500-student benchmark output observed during the suite:
    - Gamification: `meCold 540ms`, `meWarm 520ms`, `lbWarm 379ms` (earlier targeted run), `compWarm 458ms` (earlier targeted run) — all under 2s.
    - Dashboards: `admin warmMs 662ms`, `teacher warmMs 439ms`, `student warmMs 670ms`, `parent warmMs 687ms`.

### Client Build
- `npm --prefix client run build`: **passed** (`20.24s`). Existing chunk-size warning (>500 kB for `index` and `LiveClassPage`) and Zod `@__PURE__` Rollup comment notices unchanged.

### Real Browser Check (`360×800`, Light & Dark Themes)
Executed against `learnnest_demo` using temporary `[94DEMO]` sectioned exam fixtures (cleaned up afterwards):
- **Student Part A** (`demo_student`, `/student/tests` & `/tests/:id/take`):
  - Light and Dark themes checked; no horizontal overflow or console errors.
  - Mobile Palette drawer grouped `Section A — Objective (5m)` and `Section B — Written (7m)`.
  - Q2 numerical showed the format hint and accepted incomplete input `"15."` before saving `"15"`.
  - Q3 fill-in-the-blank accepted Gujarati `"નવી દિલ્હી"`.
  - Q4 descriptive updated the live character counter (`64 / 1000`).
  - Completion screen showed `Marking pending` (never `0`, `null`, or `NaN`).
  - Caught raw status badge text `marking_pending` on `/student/tests`; fixed in `TestsListPage.jsx` (`STUDENT_STATUS`) and `TestResultsPage.jsx` (`STATUS_LABEL`) and rebuilt.
- **Teacher & Student Part B** (after closing the demo test):
  - Student `/student/tests` badge read `Marking pending`; `/review` showed the `Marking pending` banner.
  - Teacher `/results` (Light & Dark, `360×800`) showed `Marking pending` for Average/Highest, section badges, student descriptive answer, and model answer. Saving marks `4` with feedback `"Clear explanation!"` showed toast `Marks saved. Final score: 11.`, updated Average/Highest to `11`, and unlocked rank `#1`.
  - Student `/review` after marking showed `Score: 11 / 12`, `Section A — Objective: 5 / 5 (2Q)`, `Section B — Written: 6 / 7 (2Q)`, Gujarati answer `"નવી દિલ્હી"`, teacher feedback `"Clear explanation!"`, and notification bell count `1`.
  - Minor observation: on `/results` before manual marking, the `Questions & Answer Key Corrections` panel shows `Attempted: 0` / `No attempts` for objective questions while marking is pending, then updates to `Attempted: 1` / `100% correct` once marking finishes.
  - All `[94DEMO]` fixtures were deleted afterwards and temporary servers stopped.

## Notes
- External services (Brevo email, Cloudinary, LiveKit, Razorpay) remain mocked in unit/integration tests as documented previously.
- `docs/sample-syllabus.pdf` remains locally deleted and untracked/unstaged.
