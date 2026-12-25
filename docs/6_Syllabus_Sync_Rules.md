# LearnNest — Syllabus Sync & Forecast Rules (v2 — Prompt 2.3)

> Updated with all Prompt 2.3 rules.

---

## 1. Single Source of Truth (Calculated, Never Stored Twice)
- Topic coverage, unit progress, batch completion percentage, and schedule forecasts are **always calculated dynamically** from:
  - `subjects.units` (`topicId`, `estimatedClasses`, `status: active | retired`)
  - `lectures` (valid lectures with `status !== 'cancelled'` and logged coverage)
  - `batches.slots` (effective-dated weekly timetable slots with `validFrom` and `validTo`)
  - `batches.previouslyCovered` (admin-recorded pre-LearnNest coverage per batch)
  - `batches.subjectTargets` (per-subject target dates; falls back to `batch.endDate`, else `"No target"`)
  - `events` (any event with `blocksClasses: true` — always `true` for holidays, optional for exams and events)
- **Never** store derived `progressPercent`, `completedCount`, or `forecastDate` as duplicated fields on `batches`, `subjects`, or `users`.
- *Deferred to Section 4:* Student missed-topic lists wait for attendance in Section 4.

---

## 2. Effective-Dated Timetable & Lazy Idempotent Lectures
- Every timetable slot on `batches.slots` has `{ _id, day (1-7), startMin, endMin, subjectId, validFrom, validTo }`.
  - Requires an assigned teacher in `batch.teaching` and `endMin > startMin` on the same day.
  - `validFrom` cannot be in the past (`>= todayIST`). Editing or removing a slot closes the old slot (`validTo`) and adds a new one; **past classes and already-started classes today never change**.
- Lectures are generated **lazily and idempotently** (`{ slotId, date }` unique partial index) using a per-batch **`generatedThrough`** IST date so reads only generate missing days (never relying solely on a daily job, and never rescanning the full year).
  - Never generates before `max(batch.startDate, slot.validFrom)` or after `min(batch.endDate, slot.validTo)`.
- **Rescheduling** a slot lecture keeps the original row as `status: 'cancelled'` (`cancelReason: 'rescheduled'`) so it is never recreated, and creates a linked extra lecture (`isExtra: true`, `rescheduledFromId`).

---

## 3. Coverage Logging & Topic Status Rule
- Coverage can be logged **only after `lecture.startAt`** (`nowUTC >= startAt`), by the assigned/substitute teacher or admin, as **either**:
  - `topics: [{ topicId, status: 'completed' | 'partial' }]`, **or**
  - `noNewTopic: true` with `noNewTopicKind` (`revision | test | doubt | other`) and a note.
- Coverage notes are **staff only** (admin & teacher — never returned to students or parents).
- Logged lectures cannot be rescheduled. Cancelling or restoring a logged lecture is **admin only** with confirmation explaining the syllabus effect. Moving a lecture into the future cannot keep coverage.
- Topic status precedence for `(batchId, subjectId, topicId)`:
  1. **`completed`** if any valid non-cancelled logged lecture (or `previouslyCovered`) marked it `completed`.
  2. Else **`partial`** if any valid source marked it `partial`.
  3. Else **`pending`**.
- Unmarked past non-cancelled lectures (`endAt < nowUTC`, `coverageLogged: false`) show **`not logged`** with a reminder. Teachers can report a past unlogged class as *"did not happen"*; admin confirms cancellation.
- Editing or cancelling a lecture recalculates progress immediately on the next read.
- Retired topics are excluded from active completion denominators (shown in history when covered) and reconnect automatically if reactivated with the same `_id`.

---

## 4. Blocking Calendar Events
- `events.blocksClasses`: **always `true`** for `kind: 'holiday'`; **optional** (`false` by default) for `exam` and `event`.
- Adding/updating a blocking event cancels matching **unlogged** lectures (`cancelledByEventId: event._id`), keeps **logged** lectures with a warning, and affects the forecast.
- Deleting/shrinking a blocking event restores **only** lectures with `cancelledByEventId: event._id` (or reassigns to another overlapping blocking event), never manually cancelled or rescheduled lectures.

---

## 5. Syllabus Completion Forecast
- **Target date:** `batches.subjectTargets` entry for `subjectId` → fallback `batch.endDate` → else `"no target"`.
- **Remaining classes (`R`):** sum over active topics: `completed → 0`, `partial → max(1, estimatedClasses - loggedPartialCount)`, `pending → estimatedClasses`.
- **Available slots (`A`):** walk from `todayIST` (unstarted/unlogged/uncancelled slots only) through `targetDate`, deduplicating every `(slotId, date)` so a slot is counted **at most once** even if both blocking-event and cancelled. Only real extra classes (`isExtra: true`, unlogged, non-cancelled, `startAt > nowUTC`) add slots.
- **Status (shown in words, not color only):** `Completed`, `No target`, `No schedule`, `On track`, or `At risk (need X extra classes)`.
