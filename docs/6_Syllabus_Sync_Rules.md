# LearnNest — Syllabus Sync & Forecast Rules (for Prompt 2.3)

> Design specification only. **Do not implement in Prompt 2.2** — built in Section 2, Prompt 2.3 alongside timetable, calendar, and lectures.

---

## 1. Single Source of Truth (Calculated, Never Stored Twice)
- Topic coverage, unit progress, batch completion percentage, student missed topics, and schedule forecasts are **always calculated dynamically** from:
  - `subjects.units` (including `topicId`, `estimatedClasses`, and `status: active | retired`)
  - `lectures` (valid lectures with `status !== 'cancelled'` and logged topic coverage entries)
  - `attendance` (confirmed student presence per lecture)
  - `enrollments` (`from`, `to`, `batchId`, `subjectIds`)
  - `batches.slots` (weekly timetable slots)
  - `events` (holidays, exams, and institute events)
  - Admin-recorded **previously covered topics** per `(batchId, subjectId)` (for topics taught before onboarding to LearnNest)
- **Never** store derived `progressPercent`, `completedCount`, `missedTopicIds`, or `forecastDate` as duplicated fields on `batches`, `subjects`, or `users`.

---

## 2. Topic Status Calculation Rule
For a given `(batchId, subjectId, topicId)`:

1. Consider all **valid** coverage sources for that batch and subject:
   - Non-cancelled lectures (`status !== 'cancelled'`) that are **not in the future** (`date <= todayIST`, or `startAt <= nowUTC`) and explicitly logged `topicId` as `completed` or `partial`.
   - Any admin-recorded **previously covered** entry for `(batchId, subjectId, topicId)`.
2. Precedence:
   - **`completed`** if **any** valid source marked the topic `completed`.
   - Else **`partial`** if **any** valid source marked the topic `partial`.
   - Else **`pending`**.
3. **Recalculation on edit or cancel:**
   - Editing a lecture's covered topics, changing a coverage status from `completed` → `partial` (or removing a topic), or changing a lecture's status to `cancelled` immediately changes the calculated topic status on the next read — no stale counters to drift.
4. **Retired topics:**
   - Topics retired in a later syllabus version (`status: 'retired'`) stay in history so past lectures remain accurate, but are excluded from active completion denominators unless explicitly viewed in history mode.
   - If a retired topic is later reactivated, it keeps the exact same `_id` so all prior lecture coverage automatically reconnects.

---

## 3. Future Lectures & Unmarked Past Lectures
- **Future lectures cannot be marked:**
  - Any attempt to log topic coverage (or mark completion) on a lecture whose IST date is after today (or `startAt > nowUTC`) is rejected by the server (`400 LECTURE_IN_FUTURE`).
- **Unmarked past lectures:**
  - Any non-cancelled past lecture (`date < todayIST`, or past its `endAt`) with **no** logged topic coverage is flagged dynamically as **`not logged`**.
  - Surface a reminder badge/banner to the assigned teacher (or substitute) and admin so unlogged classes do not silently skew syllabus progress or forecasts.

---

## 4. Previously Covered Topics (Admin Backfill per Batch)
- When a batch starts using LearnNest mid-session, an admin can record **previously covered topics** for `(batchId, subjectId)` — e.g. marking topics taught before LearnNest adoption as `completed` (with optional note / covered-before date).
- These entries feed directly into the same topic-status precedence rule (§2) so progress and remaining-class forecasts start accurately from day one.
- Entries are audited in `activityLogs` and never overwrite actual lecture logs.

---

## 5. Student Missed Topics Rule
For a given `(studentId, subjectId)`:

- A topic is considered **`missed`** if it was taught in the student's batch (via a valid, non-cancelled, logged lecture) while **either**:
  1. The student was marked **`absent`** in confirmed attendance for that lecture, **OR**
  2. The lecture occurred **before** the student joined that batch (`lecture.date < enrollment.from`, i.e., late admission / mid-term transfer),
- **UNLESS** the student attended a valid lecture covering that same `topicId` elsewhere (for example, in a previous batch before transfer, an extra/remedial class, or a watched/completed catch-up session where defined by Section 4).
- Previously covered topics recorded before `enrollment.from` are surfaced clearly as *pre-enrollment topics* so teachers know the student may need catch-up support.

---

## 6. Syllabus Completion Forecast
For a given `(batchId, subjectId)` against a target date (e.g. exam date or `batch.endDate`):

1. **Remaining estimated classes (`R`):**
   - For each **active** topic in `subjects.units`:
     - If `completed` → `0` remaining classes.
     - If `partial` → `max(1, topic.estimatedClasses - loggedPartialClasses)` (always **at least `1`** remaining class for a partial topic!).
     - If `pending` → `topic.estimatedClasses` (default `1` if unset).
   - `R = sum(remaining classes across active topics)`.
2. **Available future teaching slots (`A`):**
   - Walk calendar days from `tomorrowIST` (plus today's remaining unlogged scheduled slot if still upcoming) through `targetDate` (inclusive).
   - Count weekly timetable slots in `batches.slots` matching `(dayOfWeek, subjectId)`.
   - Subtract:
     - **Holidays / blocking events** from `events` (`kind: 'holiday'` or exam days blocking regular classes) that apply to this batch (`batchIds` empty = all batches, or includes `batchId`).
     - **Cancelled lectures** already scheduled for this `(batchId, subjectId)`.
   - Add any **extra** scheduled (non-cancelled) lectures for this `(batchId, subjectId)`.
3. **Output:**
   - **Projected finish date:** the IST date of the `R`-th available teaching slot (or `null` if insufficient timetable slots exist).
   - **Slack / deficit:** `A - R` classes.
   - **Status indicator:**
     - `on_track` if `A >= R` (projected finish `<= targetDate`)
     - `at_risk` if `R > A` (projected finish `> targetDate`, showing how many extra classes are needed: `R - A`).
     - `no_schedule` if weekly slots for `(batchId, subjectId)` are empty (`A = 0` and `R > 0`).
