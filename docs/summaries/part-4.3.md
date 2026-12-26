# Part 4.3 Summary — Recorded Lectures, Watch Progress, Bookmarks, Watermark & Live Polls

## 1. Features done (IDs)
- **Step 0 — Baseline Full Suite**: `14/14` test files, `80/80` tests passed in one single run (`388.31s`) before any 4.3 changes.
- **F3 — Recorded Lectures Catalog & Standalone Uploaded Videos**:
  - `GET /lectures/recordings` with `subjectId`, `topicId`, `fromDate`, `toDate`, `batchId`, and `search` filters (paginated).
  - **Current active batch:** student sees all recordings for their subjects, **including classes from before they joined**.
  - **Old batch (transferred/promoted/left):** student sees **only** classes held during their enrollment interval (`from <= date && (!to || date < to)`) for subjects they took.
  - **Archived batch/subject:** keeps recordings viewable for everyone who had access (Addition #6).
  - **Parents:** strictly `403` (no `Recordings` nav link, blocked from catalog, watch links, progress, bookmarks, and polls).
  - **Standalone uploaded videos (`kind: 'video'`):** teacher/admin can share one or more ordered YouTube links across multiple batches (`POST /lectures/videos`). Strictly excluded (`kind: { $ne: 'video' }`) from **timetable**, **attendance**, **syllabus progress**, **forecast**, **holidays**, and **needs-cover**.
  - **Ownership & soft delete (Addition #3):** only the uploading teacher or admin can edit or delete (`403` for other teachers). Delete sets `hidden: true` while keeping `watchProgress` history intact.
  - **One-time notifications (Addition #4):** uploading or sharing with newly added batches notifies eligible students **once** (`video_avail:<videoId>:<studentId>`).
  - **Unavailable / non-embeddable video:** catches YouTube IFrame API errors (`2`, `5`, `100`, `101`, `150`), displays a clear message, and provides a one-click **`Report to Teacher`** action (`POST /lectures/:id/recording-report`, deduped per 24h).
- **F4 — Playback Speed, Resume, Anti-Skip Tracking & "Caught Up"**:
  - YouTube IFrame Player API with speed selector (`0.75×`, `1×`, `1.25×`, `1.5×`, `2×`) and per-part resume.
  - Tracks **actual played segments** (`watchedRanges`) while playing (ignores seek/skip jumps); saves periodically (~15s), on pause/end, and on tab hide/leave.
  - **Server validation (Addition #2):** finite ranges clamped within `[0, effectiveDuration]`, max `200` ranges per save, per-user rate limit (`12/60s` → `429`), **duration cannot shrink across saves**, and multi-device `watchedRanges` are union-merged.
  - **`"Caught up through recording"`**: dynamically calculated in Missed Topics once **`>= 80%` of all parts** of the class that completed the missed topic are watched — **attendance always stays `absent`**.
  - **Replaced links reset that part:** updating `recordingParts` pulls stale `watchProgress.parts` entries for any replaced/removed `youtubeId`.
- **F6 — Live Polls**:
  - Teacher creates 2–6 option poll (`POST /lectures/:id/polls`), atomic guard allows **at most one open poll** (`409 POLL_ALREADY_OPEN`).
  - **In-room eligible voting only (Addition #5):** only eligible students confirmed in the live class (`listParticipants` in `livekit` mode) can vote (`403 NOT_IN_LIVE_CLASS` otherwise). Atomic single vote per student (`409`).
  - Teacher sees live counts anytime; **students see results only after poll closes**.
  - `End Class` auto-closes all open polls, and restarting before `endAt` **keeps old polls closed** (Addition #5).
  - Real-time `poll:update` Socket.IO event refreshes polls live.
- **F7 — Private Bookmarks & Fullscreen Watermark**:
  - Private per-user bookmarks (`GET/POST /bookmarks`, `DELETE /bookmarks/:id`) with timestamp & note.
  - **Keyed by `youtubeId`, NOT `partIndex` (Addition #1):** reordering parts keeps bookmarks valid; replacing/removing a video marks its bookmark `available: false` (`"Unavailable (video replaced)"`).
  - **Watermark:** student name + admission ID rendered inside the player wrapper; custom `Fullscreen` button (`requestFullscreen()` on the wrapper with `fs=0` on YouTube embed) keeps the watermark visible in full screen, shifting corners every 30s.

## 2. Files added or changed
### Server (`server/`)
- New models: `src/models/WatchProgress.js`, `src/models/Bookmark.js`.
- Updated model: `src/models/Lecture.js` (`topicIds`, `uploadedBy`, `hidden`, `hiddenAt`, `hiddenBy`).
- New services/routes: `src/services/{polls,bookmarks}.service.js`, `src/modules/bookmarks/bookmarks.routes.js`, `src/modules/lectures/recordingsAndPolls.routes.js`.
- Updated: `src/services/recordings.service.js`, `src/services/liveClass.service.js` (auto-close polls on End Class), `src/services/attendance.service.js` (`caughtUp` + exclude `kind: 'video'`), `src/services/progress.service.js`, `src/services/cover.service.js`, `src/modules/events/events.service.js`, `src/modules/lectures/lectures.service.js`, `src/app.js`.
- New test: `tests/recordingsAndPolls.test.js` (`4` tests).

### Client (`client/`)
- New hook/components/pages (`src/features/live/`): `api/useRecordingsAndPolls.js`, `components/LivePollsPanel.jsx`, `pages/{RecordedLecturesPage,WatchRecordingPage}.jsx`.
- Updated: `src/features/live/pages/LiveClassPage.jsx` (embedded `LivePollsPanel` + `poll:update`), `src/features/attendance/components/MissedTopicsCard.jsx` (`Caught up through recording` badge + `/recordings/:id` link), `src/app/router.jsx`, `src/app/layouts/{Student,Teacher,Admin}Layout.jsx`.

### Docs
- Updated: `docs/2 - Database_Design.md`, `docs/3 - API_List.md`, `docs/5 - LearnNest_Roadmap.md` (**Section 4 → Done**).
- Created: `docs/summaries/part-4.3.md`.

## 3. Endpoints built (under `/api/v1`)
- `GET /lectures/recordings` *(admin, teacher, student; parent `403`)*
- `POST /lectures/videos`, `PATCH /lectures/videos/:id`, `DELETE /lectures/videos/:id` *(admin, uploading teacher)*
- `POST /lectures/:id/recording-report` *(admin, teacher, student)*
- `GET /lectures/:id/progress`, `PUT /lectures/:id/progress` *(student writes; parent `403`)*
- `GET /lectures/:id/polls`, `POST /lectures/:id/polls`, `PATCH /lectures/:id/polls/:pollId`, `POST /lectures/:id/polls/:pollId/vote`
- `GET /bookmarks`, `POST /bookmarks`, `DELETE /bookmarks/:id` *(private to owner)*

## 4. Collections and fields used
- **`watchProgress`** *(new)*: `studentId`, `lectureId`, `positionSec`, `completed`, `parts [{ partId, youtubeId, positionSec, durationSec, watchedRanges, watchedSec, completed, updatedAt }]`.
- **`bookmarks`** *(new)*: `userId`, `kind`, `refId`, `youtubeId`, `positionSec`, `note`.
- **`lectures`**: added `topicIds`, `uploadedBy`, `hidden`, `hiddenAt`, `hiddenBy`; uses existing `sharedBatchIds` and `polls[]`.
- **`notifications`**: `recording_available`, `video_avail:*`, `recording_broken_report`.

## 5. Tests run, with real results
- **Step 0 full server suite (`task-2073`)**: **PASS** — `14/14` files, `80/80` tests passed in one single run (`388.31s`).
- **Post-4.3 server tests**:
  - `tests/attendance.test.js` (`task-2125`): **PASS** — `4/4` passed (`38.59s`).
  - `tests/liveClasses.test.js` (`task-2125`): **PASS** — `4/4` passed (`31.58s`).
  - `tests/recordingsAndPolls.test.js` (`task-2125` caught `prog.progress.subjects[0].completedTopicCount` test assertion path → fixed; re-run `task-2142`): **PASS** — `4/4` passed (`31.46s`):
    1. Range merging & out-of-bounds clamping.
    2. Current-batch (before joining) vs old-batch `[from, to)`, parent `403`, archived batch & subject remain viewable (#6).
    3. Uploaded videos excluded from timetable/syllabus progress, uploader/admin-only edit & soft-delete keeping `watchProgress` (#3), one-time upload/share notices (#4), monotonic `durationSec` + multi-device union merge (#2), `80%` across all parts sets `caughtUp: true` while attendance stays `absent`, `youtubeId` bookmark survives reorder & marks unavailable on replace (#1), replaced link resets part progress, broken report deduped 24h.
    4. Live polls: 2–6 options, one open (`409`), in-room-only vote (`403`), atomic single vote (`409`), hidden live counts for students, revealed on close, End Class closes & restart keeps closed (#5).
- **Client production build (`task-2126` + final rebuild after unmount token guard)**: **PASS** — `1948` modules, `HEX_MATCHES=0` across `client/src/features/live/`, LiveKit isolated strictly in `LiveClassPage`.
- **Browser check (all 4 roles on `learnnest_test`, desktop + `360x800`, Light & Dark)**: **PASS** — `0` console errors, `0` horizontal overflow (`345px` exact inside `360px` viewport):
  - **Student (`b43_student`)**: `Recordings` link present; `/student/recordings` shows both `Apriori Full Lecture` (`Watched`) and `Quick Revision Video` (`Uploaded Video`) with filters; `/student/attendance` shows `0%` (`Absent 1`) AND `Apriori Algorithm` with **both** `Caught up through recording` and `Absent` badges + `Watch Recording` link; `/recordings/...` shows watermark `Riya Shah · LN2026-4301` inside player bounds, speed controls (`0.75×`–`2×`), `88% watched`, custom `Fullscreen`, clickable `Important formula` bookmark (jumps to `0:25`), and `Old removed video` marked `Unavailable (video replaced)`.
  - **Parent (`b43_parent`)**: no `Recordings` nav link; direct `/recordings/...` returns `403` with friendly error screen.
  - **Teacher (`b43_teacher`)**: `/teacher/recordings` shows `Add Video` + delete button on `Quick Revision Video` only (not class recording).
  - **Admin (`b43_admin`)**: `/admin/recordings` shows both items and `Add Video`.
  - *Minor finding fixed post-check:* two `PUT /progress` calls fired during unmount after sign-out (`401`); added `getStoredToken()` guard in `flushProgress()` and rebuilt cleanly.
- **Cleanup (`cleanup-browser-43.mjs` on `learnnest_test`)**: **PASS** — deleted `bookmarks: 2`, `watchProgress: 1`, `attendance: 1`, `lectures: 2`, `enrollments: 1`, `batches: 1`, `subjects: 1`, `courses: 1`, `notifications: 0`, `activityLogs: 0`, `users: 4`. Both temporary server daemons stopped.
- **Git secrets check**: only `client/.env.example` and `server/.env.example` tracked.

## 6. Not done, known issues, assumptions
- **Plain security limitations of YouTube embeds (cannot be prevented):**
  1. **Copying the YouTube link:** Any viewer with access to the browser DevTools or YouTube player controls can extract the underlying Unlisted YouTube URL and share it externally.
  2. **Screen recording:** A student can record their screen using OS/phone/external software. The moving name + student ID watermark acts purely as a deterrent, not DRM.
- Full 15-file server suite was **not** re-run as a single invocation after 4.3 edits (`14/14` `80/80` passed in Step 0 before 4.3 edits; `attendance`, `liveClasses`, and `recordingsAndPolls` `12/12` passed after 4.3 edits).
- **Section 4 (Classes and attendance) is complete.** Section 5 (Study and tests) is not started.

## 7. Manual steps for you
1. Tighten MongoDB Atlas Network Access (remove `0.0.0.0/0`) before production deployment in Section 8.
2. Ready for **Section 5, Prompt 5.1** (Study and tests) whenever you say.
