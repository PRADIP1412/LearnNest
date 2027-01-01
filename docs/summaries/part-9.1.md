# Summary — Section 9, Prompt 9.1 (FE7 & FE6)

**Branch:** `enhancements` (branched from `v1.0`; **not** merged into `master`, no deployment performed)
**Features:**
- **FE7:** Similar solved doubts (separate cleaned copy) + calculated doubt response-time tracking
- **FE6:** Student chapter-wise learning path + `youtubeId`-keyed video timestamp markers

---

## 1. Database & Schema Changes
- **New collection `shareddoubts`** (`server/src/models/SharedDoubt.js`):
  - Separate cleaned copy of an `answered` or `resolved` doubt. Never stores `studentId`, student name, `batchId`, images, or reply files.
  - Fields: `sourceDoubtId` (unique), `subjectId`, `topicId`, `title`, `questionText`, `answerText`, `tokens` (Unicode NFC English/Gujarati/Hindi), `sourceQuestionId` (sparse, for dynamic open-test copy-chain checks), `sharedBy`, `sharedAt`.
  - Indexes: `sourceDoubtId` unique, `subjectId + topicId + sharedAt`, `sourceQuestionId` sparse.
  - Registered in `server/scripts/ensureIndexes.js` (**not** run against the real `learnnest` database).
- **Updated `lectures`** (`server/src/models/Lecture.js`):
  - Added `videoMarkers[]` subdocument array keyed by `youtubeId` (never `partIndex`): `{ _id, youtubeId, timeSec (0–43200), label (2–120), createdBy, createdAt }`.
- Docs updated: `docs/2 - Database_Design.md`, `docs/3 - API_List.md`, `docs/5 - LearnNest_Roadmap.md`.

---

## 2. Backend Changes
- `server/src/utils/textMatch.js` *(new)*: Unicode NFC tokenizer supporting English, Gujarati, and Hindi combining vowel marks (`\p{M}`), stopwords, and `scoreDoubtMatch` requiring **same topic OR at least 2 shared meaningful words** (no AI, no new package).
- `server/src/services/tests.service.js`: Added bidirectional `replacesQuestionId` copy-chain traversal (`expandQuestionCopyChains` / `getQuestionIdsInAnyOpenTestWithChain`) so open-test guards cover copies in both directions.
- `server/src/services/doubts.service.js` & `server/src/modules/doubts/doubts.routes.js`:
  - Static routes registered **before** `/:id`: `POST /doubts/similar`, `GET /doubts/shared`, `DELETE /doubts/shared/:sharedId`, `GET /doubts/response-times`.
  - `POST /doubts/:id/share` and `DELETE /doubts/:id/share`: admin or assigned teacher **who still teaches that subject in that batch**; `answered`/`resolved` only; open-test copy-chain check; post-upsert status re-check for share/follow-up race safety.
  - `DELETE /doubts/shared/:sharedId`: also allowed for **any** teacher currently teaching that subject in that batch from the shared list without exposing the private doubt.
  - `GET /doubts/shared`: never leaks `sourceDoubtId`; filters out copies whose source doubt is no longer `answered`/`resolved` or whose question copy chain is in any open test.
  - Student follow-up / reopen automatically unshares the cleaned copy.
  - `GET /doubts/response-times`: calculated (not stored) from `doubt.createdAt` to the **first reply by `role === 'teacher'`** (admin replies and follow-ups ignored); credits the replying teacher even after reassignment; IST `fromDate`/`toDate` filter on `doubt.createdAt`; returns median, count, and unanswered doubts separately (`null` / `"No data"` when empty). Teacher sees own; admin sees all by teacher and subject.
- `server/src/services/learningPath.service.js` *(new)* & `server/src/modules/subjects/subjects.routes.js`:
  - `GET /api/v1/subjects/:id/learning-path` (student only, `403` others).
  - Current active enrollment only. Calls `syncStudentRevisionItems` before reading revision status.
  - Per syllabus unit (ignoring retired units/topics and drafts; no locking):
    - **Class coverage** (explicitly labeled as class coverage, not student attendance)
    - Notes (informational only; excluded from progress %)
    - Recordings (watched/available)
    - Practice tests (online `test`/`daily`/`dpp` of student's batch and subject only; no `offline`, no `revision`, no not-yet-open; ignores voided questions; applies only if submitted attempt or open test student can still start; complete after 1 submitted attempt)
    - Revision status
  - Empty steps omitted; `progressPercent: null` when 0 applicable steps.
- `server/src/services/recordings.service.js` & `server/src/modules/lectures/recordingsAndPolls.routes.js`:
  - `GET /lectures/:id/markers`, `POST /lectures/:id/markers`, `DELETE /lectures/:id/markers/:markerId`.
  - Keyed by `youtubeId`; max `30` markers per `youtubeId` and unique `(youtubeId, timeSec)` enforced atomically via conditional MongoDB `findOneAndUpdate`.
  - Replaced video hides old markers automatically. Same viewers as recording (`parent` gets `403`); write restricted to assigned/substitute teacher or admin (uploader or admin for `kind === 'video'`).

---

## 3. Frontend Changes
- `client/src/features/doubts/api/useDoubts.js`: Added hooks for similar doubts, shared list, share/unshare, unshare by `sharedId`, and response times.
- `client/src/features/doubts/pages/DoubtsPage.jsx`:
  - Debounced `POST /doubts/similar` inside the Ask Doubt modal (non-blocking).
  - Added `Response Times` tab (IST date filters, median/count/unanswered, `"No data"` empty state) and `Shared Solved` tab (`Unshare` via `sharedId`).
  - **Bug fixed during verification:** `<Tabs>` in `DoubtsPage.jsx` originally passed `activeId`/`tabs` instead of `value`/`items`, preventing `Response Times` and `Shared Solved` from rendering. Fixed and re-verified in browser.
- `client/src/features/doubts/pages/DoubtDetailPage.jsx`: Share/Edit/Unshare cleaned copy modal (pre-filled with PII warning) and Similar Solved Doubts panel for staff.
- `client/src/features/live/api/useRecordingsAndPolls.js` & `client/src/features/live/pages/WatchRecordingPage.jsx`:
  - Video Timestamps card with `MM:SS`/`HH:MM:SS` input, **"Use current time"** button, delete button, and jump-to-marker clearing `lastSampleRef.current` before seeking so skipped time is not sampled as watched.
- `client/src/features/academics/pages/LearningPathPage.jsx` *(new)*, `client/src/app/router.jsx` (`/student/subjects/:id/path`), and links from `StudentBatchPage.jsx` and `SyllabusViewPage.jsx`.

---

## 4. Verification Results (Real Runs Only)

### Automated Tests
- **Targeted run (6 files):** `enhancements91`, `revisionAndAi`, `doubtsAndChats`, `recordingsAndPolls`, `syllabus`, `securityAudit81` — **`6/6` files, `25/25` tests passed**.
- **Full server suite (single run):** `npm --prefix server test`
  - **Result:** `27/27` test files passed, **`129/129` tests passed**, duration `728.42s`.
  - New `server/tests/enhancements91.test.js` (`5` tests, `18756ms`):
    - Unicode tokenizer/matching helper test
    - Similar solved doubts: privacy, share/edit vs unshare (`#3`), `POST /similar` (`#4`), copy-chain open-test guard (`#1`), source status guard (`#2`) & follow-up race (`#2`)
    - Response times: first teacher reply only, credits replier after reassignment, IST date filters, median & `No data`
    - Learning path: student-only, active batch only (`#6`), class coverage (`#9`), online practice rules (`#7`), revision sync (`#8`), notes excluded & empty omitted
    - Video timestamps: `youtubeId`-keyed, atomic 30-limit & duplicate check, replaced hides, uploader/admin rules & parent `403`

### Client Build
- `npm --prefix client run build` (after `<Tabs>` fix): **Passed** (`28.39s`, `1994 modules transformed`).

### Browser Verification (`learnnest_demo`, `360x800`, Light & Dark)
- `/student/subjects/:id/path`: **Pass** — showed `"Class coverage"`, `"Not attendance."`, `"Not tracked in progress"`, `"no locking"`, `0px` page overflow in both themes.
- `/student/doubts` (Ask modal): **Pass** — non-blocking similar match (`9.1 Demo: Unit 1 Formula Overview`) displayed for `"key formula overview"`, `0px` page overflow.
- **Real browser video marker-jump check (`/recordings/:id`):** **Pass** — YouTube iframe (`M7lc1UVf-VE`, `durationSec: 1343`) started at `0% watched`; clicked the `3:00` marker, video jumped to ~`3:00` and played ~19s (`Save at 3:03` → `Save at 3:17`); two `PUT .../progress` returned HTTP `200`; after leaving and returning, `GET .../progress` returned `positionSec: 199`, `watchedSec: 18.99`, `watchedPercent: 1`, `completed: false` (badge `1% watched`). The 180 skipped seconds were **not** counted as watched. *(Note: `watchedRanges` itself is not exposed by `GET .../progress`.)*
- `/recordings/:id` (teacher): **Pass** — Add marker form, **"Use current time"** button, delete buttons, `0px` page overflow in both themes.
- `/doubts/:id` (admin): **Pass** — `Edit Shared Copy`, `Unshare`, `Shared (cleaned copy)` badge, `0px` page overflow in both themes. *(Similar panel was empty on that doubt because `excludeDoubtId` excluded its own sole shared copy.)*
- `/teacher/doubts` and `/admin/doubts` (re-check after `<Tabs>` fix): **Pass** — `Doubts Queue`, `Response Times`, and `Shared Solved` tabs all rendered; `Response Times` showed `Median First Teacher Reply: No data`, `Teacher Replies Counted: 0`, `Unanswered Doubts: 0 (0 ≥48h)` (and `By Teacher` / `By Subject` empty states on admin); `Shared Solved` showed `9.1 Demo: Unit 1 Formula Overview` with `Unshare`; `0px` page overflow in both themes; `0` console errors; `0` HTTP `>=400` requests.
- Temporary 9.1 demo fixtures on `learnnest_demo` were cleaned up and both temporary dev servers were stopped.

---

## 5. Mocked / Not Run / Honest Limitations
- **Not run against production DB:** `server/scripts/ensureIndexes.js` was updated with `SharedDoubt.js`, but was **not** run on the real `learnnest` database per instructions.
- **Mocked in automated tests:** External services (Brevo email, LiveKit, Razorpay, Cloudinary, Gemini) remain mocked in the server integration suite and were not live-tested in 9.1.
- **Browser checks scope:** Response Times browser UI was verified with `0` counted replies (`No data` state); non-empty median/teacher/subject breakdown tables were verified by automated integration tests (`enhancements91.test.js`).
- **Pre-existing repo state:** Local deleted `docs/sample-syllabus.pdf` was left untouched and uncommitted.
- **YouTube embed player:** `watchedRanges` is stored server-side and verified by tests; the browser check observed `positionSec`, `watchedSec`, `watchedPercent`, and `completed` from `GET .../progress`.
