# Part 7.1 Summary — Role Dashboards (K1–K3), Charts & Academic History (B3)

**Date:** 2026-12-28  
**Status:** Done (7.1 complete & verified; 7.2 not started)

## 1. Features done (IDs)
- **Step 0 Baseline:** Full server suite already passed on commit `a723eed` (**`22/22` files, `109/109` tests**, `589.30s`) with zero code changes prior to 7.1.
- **K1, K2, K3 — Single Role Dashboard Endpoint (`GET /api/v1/dashboard`):**
  - One call per role reusing canonical services (`computeInvoiceState`, `buildFeeReport`, `getPerformance`, `computeBatchProgress`, `getNeedsCoverList`, `syncStudentRevisionItems`, `ensureLecturesForBatches`, `ensureAutoDailyQuizzesForDate`).
  - **Correction #1:** Parent's children come **strictly** from `studentProfile.parentIds` (never `parentProfile.childIds`). Any other `?childId=` or history ID returns `403 FORBIDDEN`.
  - **Correction #2:** Watermark-bounded catch-up to `todayIST` (never past or future): catches up behind batches (`generatedThrough < todayIST`), today's auto daily quizzes (`dash_auto_quiz:<todayIST>`), and student revision items (`dash_rev_sync:<studentId>`) once after server sleep so dashboard and detail pages always agree. Warm reads execute zero generation writes.
  - **Correction #3:** Admin attendance overview chart shows **`Present` and `Absent` only** (matching `Attendance.js` statuses).
  - **Correction #5:** Each independent widget runs inside `Promise.allSettled`; failures log details strictly to server `console.error` and return `{ ok: false, error: 'Unable to load this section right now. Please try again.' }` without blanking the dashboard.
  - **Student:** Attention KPIs first (`Revision Due`, `Pending Work`, `Attendance`, `Fee Dues`), signature **Study Loop SVG progress ring**, `Today's Classes`, `Pending Work`, `Upcoming Tests`, `Syllabus Progress`, `Notices`. Zero remarks, zero open-test answers.
  - **Parent:** Child switcher (`studentProfile.parentIds`), `Attendance`, `Quiz Streak` + batch rank, `Fee Dues`, `Recent Closed Results`, `Upcoming Work`, `Teacher Feedback` (`visibleToParent: true` only).
  - **Teacher:** **Zero fee data anywhere** — `Unlogged Classes`, `Unmarked Attendance` (48h window), `Open Doubts` (oldest first + 48h+ count), `Work to Grade`, `Today's Classes`, `Batches Behind Target`, `Upcoming Cover Duties`.
  - **Admin:** `Pending Admissions`, `Open Tickets`, `Leaves & Cover`, `Unbilled Students`, `Students & Staff`, `Collections & Dues` (today, month, FY, overdue, unallocated review count), `Attendance (30 Days)`, plus **lazy-loaded Chart.js Analytics** (`AdminChartsPanel`: 6-month Collections vs Reversals Bar, 30-day Present/Absent stacked Bar, Outstanding Fees by Batch Doughnut) with theme-reactive CSS token colors and toggleable accessible data tables.
- **B3 — Academic History (`GET /api/v1/users/:id/history`, supports `me`):**
  - Cross-year enrollments, attendance by subject (confirmed, non-cancelled), closed/published tests & exams (zero open tests/answers), competition ranks, quiz streaks, and role-scoped remarks (never to student; `visibleToParent: true` only to parent; all to admin/permitted teacher).
  - **Correction #4:** Teachers see history **strictly for subjects they currently teach that actively enrolled student** (`active batch.teaching` intersected with enrollment `subjectIds`). Loses access after transfer unless teaching the new batch (`403`).

## 2. Files added or changed
### Server (`server/`)
- New: `src/services/academicHistory.service.js`, `src/services/dashboard.service.js`, `src/modules/dashboard/dashboard.routes.js`, `tests/dashboardAndHistory.test.js`.
- Updated: `src/app.js` (mount `/api/v1/dashboard`), `src/modules/users/users.routes.js` (`GET /:id/history`), `src/services/performance.service.js` (added `skipAutoGenerate`, `preloadedStudentId`, `preloadedBatchId`, and scoped `Subject.find` to referenced subject IDs only).

### Client (`client/`)
- Packages added (`docs/4 - LearnNest_Project_Rules.md` §2): **`chart.js`**, **`react-chartjs-2`** (`0` vulnerabilities).
- New: `src/features/dashboards/api/useDashboard.js`, `src/features/dashboards/components/{SectionFrame,StudyLoopRing,AdminChartsPanel,AcademicHistoryPanel}.jsx`, `src/features/dashboards/pages/AcademicHistoryPage.jsx`.
- Updated: `src/features/dashboards/{Admin,Teacher,Student,Parent}DashboardPage.jsx`, `src/app/router.jsx`, `src/app/layouts/{Student,Parent}Layout.jsx`, `src/features/users/pages/UserDetailPage.jsx`, `src/features/academics/pages/TeacherStudentDetailPage.jsx`.

### Docs
- Updated: `docs/3 - API_List.md`, `docs/5 - LearnNest_Roadmap.md` (`Section 7` → in progress: 7.1 done).
- Created: `docs/summaries/part-7.1.md`.

## 3. Bugs caught & fixed during testing and browser check
1. `studentProfile.remarks[]` uses **`teacherId`** (not `by`) — fixed in `dashboard.service.js` and `academicHistory.service.js`.
2. `Invoice` projection in `dashboard.service.js` used `finePerDay fineCap` instead of **`discount lateFinePerDay maxFine`** — fixed so live IST late fines match the Fee Desk identically.
3. Parent dashboard field mapping used `streaks` / `assessmentLeaderboard` instead of **`streak` / `assessmentBoard`** — fixed to match `getPerformance`.
4. **500-student performance catch (Correction #6):** First benchmark run showed Parent warm latency at **`2,620 ms`** (over the 2s target) because `getPerformance` called `Subject.find({})` across all 212 subjects and repeated parent/enrollment queries. Scoping `Subject.find({ _id: { $in: ... } })` and passing `preloadedStudentId`/`preloadedBatchId` cut Parent warm time to **`708 ms`**.
5. **Browser check caught 3 UI issues (all fixed & re-verified):**
   - React duplicate key warning on same-timestamp remarks → added index suffix in `academicHistory.service.js`, `dashboard.service.js`, and `AcademicHistoryPanel.jsx`.
   - `360px` horizontal overflow on student `Syllabus Progress` card → added `min-w-0 overflow-hidden` on `SectionFrame.jsx` and `min-w-0 break-words` on `StudentDashboardPage.jsx`.
   - Stale cross-user cache flash when logging in as Parent right after Student logout → scoped `useDashboardQuery` / `useAcademicHistoryQuery` keys by `userId` in `useDashboard.js`.

## 4. Real Verification Results
- **Integration test suite (`npm --prefix server test -- tests/dashboardAndHistory.test.js`):** **PASS — `1/1` file, `2/2` tests** (`35.04s`).
  - Verified empty institute, all 6 corrections, exact parity with `getAttendanceReport`, `computeBatchProgress`, `buildFeeReport`, `getNeedsCoverList`, `listNotBilledEnrollments`, privacy rules across all 4 roles, server-sleep catch-up, and partial failure generic error masking.
- **500-student benchmark (Correction #6 — real 500 students, 500 enrollments, 500 attendance rows, 500 invoices in `learnnest_test`):** **PASS — all 4 roles under `900 ms` warm:**
  | Role | Cold (ms) | Warm (ms) | Payload (KB) | Target (< 2,000 ms) |
  |---|---:|---:|---:|---|
  | Admin | `1,012 ms` | **`894 ms`** | `1.58 KB` | PASS |
  | Teacher | `435 ms` | **`453 ms`** | `0.68 KB` | PASS |
  | Student | `660 ms` | **`884 ms`** | `1.16 KB` | PASS |
  | Parent | `765 ms` | **`708 ms`** | `0.86 KB` | PASS |
- **Client production build (`npm --prefix client run build`):** **PASS** (`22.05s`), **`HEX_CHECK=0`** across `client/src/features/dashboards/`. Chart.js isolated into lazy chunk `AdminChartsPanel` (`184.35 kB` / `63.81 kB` gzip).
- **4-role browser check (`http://localhost:5173` on `learnnest_test`, host-verified origin `http://localhost:5173`, `blocked_origins: none`):** **PASS** — `0` console errors, `0` HTTP `>=400` errors, `0` horizontal overflow at `360×800`, Light & Dark themes verified across Admin (3 Chart.js canvases + `Show data tables`), Teacher (zero fee data + subject-scoped history), Student (Study Loop SVG ring + no remarks), and Parent (child switcher + visible feedback only + clean logout/login transition). *(Screenshots withheld by host policy as sensitive pages.)*
- **Cleanup:** `71demo` records deleted from `learnnest_test` and both temporary dev servers stopped.

## 5. Not done / Open
- Full 23-file server suite was **not** re-run after 7.1 edits (`dashboardAndHistory.test.js` `2/2` passed after edits; baseline `22/22` `109/109` passed before 7.1 edits).
- **Prompt 7.2** (reports, global search, public landing page) is not started.
- Deleted `docs/sample-syllabus.pdf` left untouched.
- Reminder: MongoDB Atlas network access is still temporarily `0.0.0.0/0` — tighten before production deploy (Section 8).
