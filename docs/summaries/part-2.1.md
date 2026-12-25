# Part 2.1 Summary — Courses, Subjects, Batches, Enrollments & Teacher Qualifications

## 1. Features done (IDs)
- **D1** — Courses and subjects (with embedded topics). Unique `course (name, stream)` and `subject (courseId, name)`. Stable topic `_id` values preserved on edits. Archive-only lifecycle (blocks archiving courses or subjects that are still in use, and blocks using archived courses/subjects in new records).
- **D2** — Batches with teaching assignments (`subjectId`, `teacherId`), academic year (`YYYY-YY` consecutive format, e.g. `2026-27`), capacity enforcement (`capacity >= activeCount`), course/year lock once enrollments exist, archive protection, and role-scoped single-request detail hydration (no N+1 per-student fetches).
- **B4** — Student enrollments: transactional atomic capacity check (`activeCount < capacity`), one active batch per student per academic year (partial unique index), transfer (different batch, same academic year), promote (later academic year), close/withdraw with `status: 'left'` (atomic conditional `{ status: 'active' }` guard preventing double-clicks or concurrent races from changing counts twice), re-enrolling clears `studentProfile.leftOn`/`leftReason` while keeping history, target-course subject validation (`409 SUBJECTS_REQUIRED_FOR_TARGET`), and concession carryover prompt (`409 CONCESSION_DECISION_REQUIRED`).
- **B6** — Student remarks (`POST /users/:id/remarks`) by admin or the teacher actively teaching that student. Strict visibility rules: students **never** receive remarks from any endpoint (including `/me` and login); parents see **only** `visibleToParent: true` remarks for their own linked children; teachers see all remarks only for students actively enrolled in their own batches (and immediately lose access after transfer unless they also teach the new batch).
- **C2** — Teacher qualified subjects (`subjectIds`, rejecting archived subjects and blocking removal of actively assigned subjects) and non-overlapping weekly availability slots (`day`, `startMin`, `endMin`). Blocks deactivating a teacher still assigned to an active batch (`409 TEACHER_ASSIGNED`) or a student with an active enrollment (`409 STUDENT_ENROLLED`).
- Activity logging for course, subject, batch, enrollment, teacher qualification/availability, and remark changes.

*(Deferred to Prompt 2.2: timetable `slots`, calendar `events`, `teacherLeaves`, substitutes, and `lectures`.)*

## 2. Files added or changed
### Server (`server/`)
- New models: `src/models/Course.js`, `src/models/Subject.js`, `src/models/Batch.js`, `src/models/Enrollment.js`
- New utility: `src/utils/academics.js` (`isValidAcademicYear`, `getAcademicStartYear`, `escapeRegex`)
- New modules:
  - `src/modules/courses/` (`courses.routes.js`, `courses.controller.js`, `courses.service.js`, `courses.validation.js`)
  - `src/modules/subjects/` (`subjects.routes.js`, `subjects.controller.js`, `subjects.service.js`, `subjects.validation.js`)
  - `src/modules/batches/` (`batches.routes.js`, `batches.controller.js`, `batches.service.js`, `batches.validation.js`)
  - `src/modules/enrollments/` (`enrollments.routes.js`, `enrollments.controller.js`, `enrollments.service.js`, `enrollments.validation.js`)
- Updated `src/modules/users/` (`users.routes.js`, `users.controller.js`, `users.service.js`, `users.validation.js`) — scoped teacher reads (`GET /users`, `GET /users/:id`), parent-only remark filtering, teacher subjects & availability validation, deactivation guards, `POST /users/:id/remarks`
- Updated `src/app.js` — mounted `/api/v1/courses`, `/api/v1/subjects`, `/api/v1/batches`, `/api/v1/enrollments`
- Updated `vitest.config.js` — added `fileParallelism: false` so integration test suites run sequentially and cannot race on shared `ActivityLog` / `Batch` cleanup
- Tests: added `tests/academics.test.js` (5 comprehensive integration tests covering all rules and user additions); updated `tests/users.test.js` non-admin access test to verify scoped teacher `GET /users` returns `200` with `[]` while blocking writes/logs with `403`

### Client (`client/`)
- New API hooks: `src/features/academics/api/useAcademics.js`
- New admin pages:
  - `src/features/academics/pages/AcademicsPage.jsx` (`/admin/academics`)
  - `src/features/academics/pages/BatchesListPage.jsx` (`/admin/batches`)
  - `src/features/academics/pages/BatchDetailPage.jsx` (`/admin/batches/:id`)
- New role pages:
  - `src/features/academics/pages/TeacherBatchesPage.jsx` (`/teacher/batches`)
  - `src/features/academics/pages/TeacherBatchDetailPage.jsx` (`/teacher/batches/:id`)
  - `src/features/academics/pages/TeacherStudentsPage.jsx` (`/teacher/students`)
  - `src/features/academics/pages/TeacherStudentDetailPage.jsx` (`/teacher/students/:id`)
  - `src/features/academics/pages/StudentBatchPage.jsx` (`/student/batch`)
  - `src/features/academics/pages/ParentChildrenPage.jsx` (`/parent/children`)
- New user section components: `src/features/users/components/UserAcademicSections.jsx` (`TeacherAcademicCard`, `AdminStudentRemarksCard`)
- Updated: `src/features/users/pages/UserDetailPage.jsx`, `src/app/layouts/{Admin,Teacher,Student,Parent}Layout.jsx`, `src/app/router.jsx`
- Browser-review fixes:
  - `src/features/academics/pages/ParentChildrenPage.jsx` — fixed React render-phase `setState` error (`useCallback` + derived `activeChildId`)
  - `src/app/ThemeSwitch.jsx` & `src/app/layouts/RoleShell.jsx` — tightened compact mobile header spacing so `LearnNest` displays completely at `360px`
  - `src/features/users/pages/UsersListPage.jsx` — allowed mobile subtitle wrapping so `@username · admissionNo` does not clip on narrow cards

### Docs
- `docs/5 - LearnNest_Roadmap.md` (marked Section 2: `In progress (2.1 done; 2.2 not started)`)
- `docs/summaries/part-2.1.md`

## 3. Endpoints built (under `/api/v1`)
- **Courses:** `GET /courses`, `POST /courses`, `PATCH /courses/:id`
- **Subjects & topics:** `GET /subjects`, `POST /subjects`, `PATCH /subjects/:id`
- **Batches:** `GET /batches`, `POST /batches`, `GET /batches/:id` (role-scoped, batched `$in` hydration), `PATCH /batches/:id`
- **Enrollments:** `GET /enrollments`, `POST /enrollments`, `POST /enrollments/:id/move`, `POST /enrollments/:id/close` (admin only; transfer, promote, close with `status: 'left'`, concession & target subject guards)
- **Users & remarks:** extended `GET /users`, `GET /users/:id`, `PATCH /users/:id`, added `POST /users/:id/remarks`

## 4. Collections and fields used
- **`courses`**: `name`, `stream`, `status` (`active`/`archived`), timestamps; unique `{ name, stream }`.
- **`subjects`**: `courseId`, `name`, `topics [{ _id, name, order }]`, `status`, timestamps; unique `{ courseId, name }`.
- **`batches`**: `courseId`, `name`, `academicYear`, `capacity`, `activeCount`, `startDate`, `endDate`, `status`, `teaching [{ subjectId, teacherId }]`, `slots` (empty placeholder schema for 2.2), timestamps; unique `{ courseId, name, academicYear }`.
- **`enrollments`**: `studentId`, `batchId`, `academicYear`, `status` (`active`/`transferred`/`promoted`/`left`), `from`, `to`, `reason`, `concessionPercent`, `subjectIds`, `feePlanId`, timestamps; partial unique `{ studentId, academicYear }` where `status: 'active'`, index `{ batchId, status }`. *(Reconciled in Part 2.2: earlier text incorrectly listed `withdrawn`, `enrolledOn`/`leftOn`/`leftReason`, `courseId`, `movedToEnrollmentId`, and `PATCH /enrollments/:id`; the real code already matched Database Design v2.2 and API List v1.0.)*
- **`users`**: extended `teacherProfile` (`subjectIds`, `availability`), `studentProfile` (`remarks`, `leftOn`, `leftReason`).
- **`activityLogs`**: audit entries for course, subject, batch, enrollment, teacher profile, and remark mutations.

## 5. Tests run, with real results
- **Full Vitest + Supertest suite (`npm --prefix server test` on `learnnest_test`, sequential `fileParallelism: false`)**: **PASS** — `7` files, `45` tests passed (`97.59s`):
  - `tests/academics.test.js`: 5 passed
  - `tests/users.test.js`: 8 passed
  - `tests/auth.test.js`: 9 passed
  - `tests/health.test.js`: 5 passed
  - `tests/helpers.test.js`: 9 passed
  - `tests/env.test.js`: 3 passed
  - `tests/testDb.test.js`: 6 passed
- **Client production build (`npm --prefix client run build`)**: **PASS** — `1873` modules transformed in `26.59s`.
- **Raw hex scan on `client/src/` (excluding `styles/index.css`)**: **PASS** — `0` matches.
- **Browser verification across all 4 roles (on isolated `learnnest_test`, cleaned up: `2` enrollments, `1` batch, `1` subject, `1` course, `9` activityLogs, `5` users deleted)**:
  - **Admin:** created course `Class 11 (Science)`, subject `Physics` (`Kinematics`, `Laws of Motion`), qualified `Prof. Aarav Mehta` + Monday `09:00–12:00` availability, created batch `Morning A`, assigned teacher, enrolled `Riya Patel` (`10%`) and `Karan Shah` (`0%`). Reload verified single batched `GET /api/v1/batches/:id` (no N+1). Light & Dark themes verified. **PASS**.
  - **Teacher:** verified `Morning A`, verified zero private/fee/concession fields on `/teacher/batches/:id`, added 1 internal + 1 parent-visible remark for `Riya Patel` (badged clearly). **PASS**.
  - **Parent:** verified child switcher (`Riya Patel`), `Physics: Prof. Aarav Mehta`, parent-visible remark shown, internal remark and `Karan Shah` absent from both DOM and API responses. Fixed initial React render-phase `setState` console error and re-checked on reload: **0 console errors, PASS**.
  - **Student:** verified `Morning A`, `Physics`, `Prof. Aarav Mehta`; zero remarks and zero classmates (`Karan Shah`) in both DOM and API responses. **PASS**.
  - **360px mobile polish (re-checked after fixes):** `LearnNest` displays completely without truncation in header, single native `<select>` arrow (`All statuses` / `All courses`), zero horizontal overflow, and `/admin/users` card subtitle (`@b21_student2 · LN2026-9902`) wraps cleanly without right-edge clipping. **PASS**.

## 6. Not done, known issues, assumptions
- Earlier two validation tests in `tests/academics.test.js` used batch name `'A'` (hitting Zod `min(2)`) — updated to `'Batch A'` and asserted `TEACHER_NOT_QUALIFIED` and `SUBJECT_COURSE_MISMATCH`.
- Earlier `tests/users.test.js` expected `403` for teachers on `GET /users` — updated to assert `200` with `[]` for teachers with no enrolled students while keeping `403` for writes, logs, students, and parents.
- Timetable (`slots`), calendar (`events`), teacher leaves (`teacherLeaves`), substitutes, and `lectures` are intentionally deferred to **Section 2, Prompt 2.2**.
- `RAZORPAY_WEBHOOK_SECRET` in `server/.env` is still `<SET_LATER>` (needed before Section 3.2).

## 7. Manual steps for you
1. None required for 2.1 — all tests, build, and 4-role browser verification passed and `learnnest_test` was cleaned up.
2. Ready to start **Section 2, Prompt 2.2** (timetable, calendar, leaves, substitutes, and lectures) whenever you say.
