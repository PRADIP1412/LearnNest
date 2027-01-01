# Summary — Section 9, Prompt 9.2 (FE2: Badges, XP & Batch Competitions)

**Branch:** `enhancements` (branched from `v1.0`; **not** merged into `master`, no deployment performed)
**Features:**
- **FE2:** Live-calculated XP & badges (single config source of truth, zero stored totals) + batch XP competitions with half-of-days eligibility, immutable finalised snapshots, and strict role privacy.

---

## 1. Database & Schema Changes
- **New collection `competitions`** (`server/src/models/Competition.js`):
  - Fields: `title`, `courseId`, `academicYear`, `batchIds` (min 2 distinct active batches of same course & academic year), `startDate` (IST `YYYY-MM-DD`, not in past on create), `endDate` (max 366 days), `status` (`active | finalised | cancelled`), `snapshot` (`batchResults[]`, `totalCompetitionDays`, `finalizedTestCount`, `unmarkedClassesWarningCount`), `finalisedAt`, `finalisedBy`, `cancelledAt`, `cancelledBy`, `cancelReason`, `createdBy`.
  - Indexes: `{ courseId: 1, status: 1, startDate: -1 }`, `{ batchIds: 1, status: 1, startDate: -1 }`, `{ status: 1, endDate: 1 }`.
  - Registered in `server/scripts/ensureIndexes.js` (**not** run against the real `learnnest` database).
- **Zero stored XP or badge totals** anywhere in MongoDB. No new fields added to `users`, `enrollments`, `tests`, `attempts`, `attendance`, `assignments`, or `submissions`.
- Docs updated: `docs/2 - Database_Design.md`, `docs/3 - API_List.md`, `docs/5 - LearnNest_Roadmap.md`.

---

## 2. Backend Changes
- `server/src/config/gamification.js` *(new)*: Single source of truth for XP weights (`+5` confirmed present attendance, `+15` on-time assignment, `+10` daily quiz, `+10` DPP, `+20` online test, `+20` published offline exam, `+10` for 75%+ bonus, `+15` additional for 90%+ bonus) and 8 dynamic badges (`first_steps`, `regular_learner`, `attendance_star`, `on_time_pro`, `quiz_streak_7`, `sharp_scorer`, `perfect_score`, `xp_500`), exposed via `GET /api/v1/gamification/rules`.
- `server/src/services/gamification.service.js` *(new)*:
  - Pure helpers: `parseDayNumberIST`, `diffDaysInclusiveIST`, `computeMergedEnrollmentIntervals` (clamped interval union over `[from, to)`), `isEligibleForCompetition` (`enrolledDays * 2 >= totalCompetitionDays`), `computeAverageXp` (`null` for 0 eligible students), `scoreAttemptForXpPure`, `evaluateBadgesPure`.
  - **Zero-answered attempt rule:** Any `test`, `daily`, or `dpp` attempt with **no answered question** earns 0 XP and unlocks NO badges (including `quiz_streak_7`), whether submitted manually or automatically.
  - **Assignment resubmission rule verified:** In `assignments.service.js`, resubmitting clears `returnedAt: null` and recomputes `isLate`. Returned submissions earn 0 until resubmitted; resubmitting on time counts **once**; resubmitting late earns 0.
  - **Competition assignment date:** `toISTDateString(submission.submittedAt)`.
  - **Unclosed tests, voided/`notScored` work & `revision` quizzes:** 0 XP and no badge unlock until `now >= closesAt` (or `published: true` for offline exams).
  - **Batch leaderboard (`"XP in this batch"`):** Active members only, scoped to work in that batch from their join date, separate from all-time XP; returns `{ rank, name, xp, isMe }` only (zero IDs/contacts/admission numbers). Includes ties at 10th place + own row.
  - **Batch competitions:** Same `courseId` + same `academicYear` + `startDate >= todayIST` + 2+ distinct active batches. Eligibility requires enrollment in that batch for **at least half of the competition days**; only eligible students' work and count enter BOTH `totalXp` and `averageXp`.
  - **Finalise & Cancel:** Finalise requires `todayIST > endDate`, zero open counted online tests, and zero **unpublished offline exams** dated inside the window; auto-submits expired `in_progress` attempts (`deadlineAt <= now`) via `finalizeOverdueAttemptIfNeeded(att, now)` before snapshotting; warns admin (non-blocking) of unmarked non-cancelled classes; atomic conditional `findOneAndUpdate({ _id, status: 'active' }, ...)` handles double clicks (`200` + `409`). Cancel only allowed while `active`.
  - **Performance (zero queries inside loops):** Batched `Promise.all` queries with minimal `.select()` + MongoDB aggregation computing `hasAnswered` server-side to avoid pulling full `answers` arrays.
- `server/src/modules/gamification/gamification.routes.js` *(new)*, `server/src/modules/competitions/competitions.routes.js` *(new)*, and mounted in `server/src/app.js`.
  - Parents receive **only their child's XP and badges** (`403` on batch leaderboards and competitions).

---

## 3. Frontend Changes
- `client/src/features/gamification/api/useGamification.js` *(new)*: TanStack Query hooks.
- `client/src/features/gamification/components/BadgesGrid.jsx`, `XpRulesPanel.jsx`, `ChildXpCard.jsx` *(new)*.
- `client/src/features/gamification/pages/StudentXpPage.jsx` (`/student/rewards`), `CompetitionsPage.jsx` (`/admin|teacher|student/competitions`), `CompetitionDetailPage.jsx` (`/admin|teacher|student/competitions/:id`) *(new)*.
  - Leaderboard explicitly labelled **`"XP in this batch"`**, separate from all-time XP.
  - Competition pages explicitly tell users: **`"batches with more classes or assigned work can earn more XP"`**.
  - Wired into `client/src/app/router.jsx`, `AdminLayout.jsx`, `TeacherLayout.jsx`, `StudentLayout.jsx`, and `ParentChildrenPage.jsx` (child's own XP & badges card only; no leaderboard or competition links for parents).

### Bugs Caught & Fixed During Verification
1. `useGamification.js` initially used `.data.data` on `apiClient`, whose response interceptor already unwraps `response.data`. Caught during the first real browser run, fixed all 9 hooks, rebuilt, and re-verified across all 4 roles.
2. `CompetitionDetailPage.jsx` had a `17px` horizontal overflow at `360x800` inside the mobile standing card (`grid-cols-3` holding `"No eligible students"` + unwrapped header). Fixed with `min-w-0`, `flex-wrap`, and a 2-column grid with `col-span-2` for Avg XP; rebuilt and re-verified at `0px` overflow in both Light & Dark themes.
3. `gamification.service.js` fixed positional call `finalizeOverdueAttemptIfNeeded(att, now)` before running tests.

---

## 4. Verification Results (Real Runs Only)

### Automated Tests
- **Targeted run (5 files):** `enhancements92`, `performanceAndQuizzes`, `studyAndAssignments`, `attendance`, `securityAudit81` — **`5/5` files, `20/20` tests passed** (`158.08s`).
- **Full server suite (single run):** `npm --prefix server test` — **`28/28` test files, `133/133` tests passed**, duration `828.14s`.
  - New `server/tests/enhancements92.test.js` (`4` tests, `30589ms`):
    - Pure helpers: half-of-days eligibility, overlapping interval union, exact integer threshold, average XP rounding, zero-answered manual & auto submits (`#1`), unclosed/revision/voided guards & badges
    - XP recalculation, real HTTP `PUT /assignments/:id/submission` & `POST /submissions/:id/return` return→resubmit on-time (counts once) & late (earns 0) (`#2`), manual empty submit (`#1`), unclosed test hide/reveal, regrade recalculation, transfer isolation (`"XP in this batch"` vs all-time XP), privacy & role boundaries
    - Competitions: validations (past start date & academic year `#4`, different course, archived batch, teacher `403`), half-of-days eligibility (excluding short-tenure student from BOTH `totalXp` & `averageXp`), unpublished offline exam block (`#3`), unmarked-classes warning (`#3`), auto-submit expired attempt before finalise (`#3`), concurrent double-finalise (`200` + `409`), immutable snapshot after mutation, cancel flow & note check (`#5`)
    - 500-student performance benchmark (`#6`)

### 500-Student Performance Benchmark (`learnnest_test`, remote Atlas)
Target: **< 2000ms** for student XP view.
- **In full suite run:**
  - `GET /gamification/me` cold: **643ms** (`19.56 KB`, HTTP `200`)
  - `GET /gamification/me` warm: **566ms** (`19.56 KB`, HTTP `200`)
  - `GET /gamification/batches/:id/leaderboard` warm: **410ms** (`14.36 KB`, HTTP `200`)
  - `GET /competitions/:id` warm: **404ms** (`1.02 KB`, HTTP `200`)
- *(Note: in the targeted run earlier, `meCold` was `1048ms`, `meWarm` `1018ms`, `lbWarm` `500ms`, `compWarm` `383ms` — both well under the 2s target. Payload size on the 250-student batch leaderboard reflects all 250 students tied at rank `#1` with `5 XP`, since ties at 10th place are all included.)*

### Client Build
- Final `npm --prefix client run build` (after `useGamification.js` & mobile overflow fixes): **Passed** (`39.58s`, `2001 modules transformed`).

### Browser Verification (`learnnest_demo`, `360x800`, Light & Dark)
- `demo_student`:
  - `/student/rewards` (all 3 tabs: `Badges & Breakdown`, `XP in this batch`, `How it works`): **Pass** — `0px` Light & Dark, `0` console errors, `0` HTTP `>=400`. Verified explicit separation note (`"XP in this batch only (from your joining date), separate from all-time XP"`) and name + XP only (no IDs/emails).
  - `/student/competitions`: **Pass** — `0px` Light & Dark, batch note visible, no admin buttons.
  - `/student/competitions/:id`: **Pass** — `Provisional` badge, batch note, mobile cards incl. `No eligible students`, no admin buttons (`17px` overflow caught and fixed, re-verified `0px` on admin detail sharing the exact component).
- `demo_teacher`:
  - `/teacher/competitions` & detail: **Pass** — read-only (no `New Competition`, `Finalise`, or `Cancel`), `0px` list overflow, `0` console errors, `0` HTTP `>=400`.
- `demo_admin`:
  - `/admin/competitions`: **Pass** — `New Competition` button rendered, `0px` Light & Dark.
  - `/admin/competitions/:id` (re-check after mobile card fix): **Pass** — `0px` Light, `0px` Dark, `Cancel` enabled, `Finalise` disabled, `Before You Can Finalise` blocker card shown, `0` console errors, `0` HTTP `>=400`.
- `demo_parent`:
  - `/parent/children`: **Pass** — `XP & Badges` card with `All-Time XP`, `Badges Earned`, `Quiz Streak`, and 8-badge grid rendered; confirmed NO leaderboard and NO `Competitions` link in mobile bottom nav or drawer; `0px` Light & Dark, `0` console errors, `0` HTTP `>=400`.
- Temporary 9.2 demo fixtures on `learnnest_demo` were deleted and both temp dev servers were stopped.

---

## 5. Mocked / Not Run / Honest Limitations
- **Not run on production DB:** `server/scripts/ensureIndexes.js` was updated with `Competition.js`, but was **not** run on the real `learnnest` database per instructions.
- **Mocked in tests:** Cloudinary / study-file verification (`verifyStudyFileList`, `deleteStudyFilesBatch`) were mocked in `enhancements92.test.js` to exercise the real `PUT /assignments/:id/submission` and `POST /submissions/:id/return` endpoints without external uploads.
- **Browser check scope:** Admin Cancel / Finalise / Create dialogs were visually checked for presence & disabled/blocker state on `learnnest_demo` without mutating the seeded competition; full create/finalise/cancel/race flows are covered by `enhancements92.test.js`. Student/teacher detail overflow was not re-opened separately after the fix because all 3 roles share `CompetitionDetailPage.jsx`, which re-verified at `0px` on admin.
- **Pre-existing repo state:** Deleted `docs/sample-syllabus.pdf` remains untouched and uncommitted.
