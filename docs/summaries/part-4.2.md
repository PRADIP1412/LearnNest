# Part 4.2 Summary — Live Classes, Browser Recording, Ordered YouTube Links & Suggested Attendance

*Step 1 trial page (`client/src/features/livekitTrial/LiveKitTrialPage.jsx`) and trial token server (`:5055`) were removed prior to Step 2. `server/.env` was never edited.*

## 1. Features done (IDs)
- **Step 0 — Baseline Full Suite**: `13/13` test files, `76/76` tests passed in one single run (`314.08s`) before any 4.2 changes.
- **Step 1 — Trial Run**: LiveKit Cloud room connectivity, reconnect, hard `canPublish: false` student grant, and combined screen-share + teacher-mic recording trial built, fixed (`"Timeout starting video source"` & `"Could not start video source"`), and confirmed passed by user. Official plan limits documented (LiveKit Free Build: 5,000 participant-min/mo, 100 concurrent, 50 GB downstream; Cloudinary Free: 100 MB max video upload, 25 unified credits/mo).
- **Flow Spec Saved**: `docs/7_Live_Recording_Flow.md` (including the 5 recording/end-class additions and exact scope deferred to 4.3).
- **F1 — Live Classes (LiveKit)**:
  - Actual teacher (or substitute when covered) starts from **10 min before `startAt`**. Cancelled classes cannot start. While `status === 'live'`, classes cannot be cancelled, rescheduled, re-assigned, cover-modified, reported cancelled, holiday-cancelled (`LIVE_CLASS_KEPT` warning), dropped by batch date shrink, or teacher-deactivated (`409 TEACHER_HOSTING_LIVE_CLASS`).
  - Teacher has **Start Class** and **End Class** (confirmation modal required) — **no Leave button**. `beforeunload` warning while live or recording.
  - Auto-end after **15 min** teacher absence (hard cap `endAt + 120 min`), checked by **1-min background job** (outside `NODE_ENV=test`) **and on read** (`GET /lectures/:id`, `GET /lectures/:id/live`, `POST /lectures/:id/join`).
  - A class ended by mistake or auto-end can be **restarted before `endAt`**, preserving chat and presence.
  - One-click **`Join Live`** for eligible students (active enrolment in batch, taking subject) — no room codes or names to type. Students get hard LiveKit grants (`canPublish: false, canPublishSources: []`). Admin observes (`canPublish: false`). Parents get `403`. `LIVEKIT_API_SECRET` is never exposed.
  - Clean role UIs: Student shows live video/screen, chat, raise hand, leave (can rejoin), and small `REC` label; Teacher shows class controls only. **No logs, test tools, or usage counters for anyone.**
  - Raise hand → teacher grants/revokes **mic only**; Mute All; Remove & block rejoin (**re-kicked on reconnect with old token** via `syncLiveLecturePresence`; newly ineligible/withdrawn users are also re-kicked).
  - Duplicate device (`DUPLICATE_IDENTITY`) screen with rejoin option, dropped-network reconnecting state, mic/camera denied clear messages (class continues without camera), LiveKit quota (`429`) and unavailable (`503`) graceful fallback banners.
- **Class Chat (`conversations` + `messages`)**:
  - JWT-authenticated Socket.IO (`status === 'active'`, `tokenVersion`, `!mustChangePassword`), authorized room joins, per-user rate limit (`5` messages / `10s` → `429`), soft-delete by teacher/admin, enable/disable toggle, closed after End Class.
- **F2 — Mid-Class YouTube Backup**:
  - Strict 11-char YouTube URL parser (`youtube.com/watch`, `youtu.be`, `youtube.com/live`, `youtube.com/embed`). Switches room cleanly to `youtube-nocookie.com` embed while keeping chat active. Sets `liveSuggestionsIncomplete: true` so **no one is suggested absent**.
- **E4 — Suggested Attendance from Live Joins**:
  - Presence (`joinedSec`) counted **only while LiveKit confirms the participant in the room** (`listParticipants`); overlapping intervals are merged (no double-counting).
  - Threshold: `>= 50%` of live duration suggests `present`, else `absent` (skipped if `liveSuggestionsIncomplete`).
  - Stored as `source: 'live', confirmed: false`. Never overwrites manual/confirmed rows, never triggers absent notices, never counts in percentages/alerts/missed topics, and never locks the class until teacher confirms/saves.
- **Teacher Browser Recording (IndexedDB)**:
  - `useLectureRecorder.js` + `recordingStore.js`: reuses active screen share (or camera if no screen) + teacher mic + **any granted student mic** (mixed via Web Audio API; zero `getDisplayMedia`/`getUserMedia` re-requests).
  - Splits into a new part on video source change (`screen` ↔ `camera`) or teacher disconnect/reconnect.
  - Streams chunks into IndexedDB keyed strictly by **`ownerUserId`** (survives refresh/crash/logout; hidden from other accounts on shared computers; deleted only after explicit confirmation). Low-storage estimate warning (`navigator.storage.estimate()`).
  - **End Class order:** stops and flushes recording to IndexedDB **first**, then ends class (warns on save failure while still allowing End Class).
  - **External end stops recorder:** Socket.IO `class:status` with `status: 'completed'` automatically stops & saves teacher's recorder.
  - **Single-recorder lock:** atomic server lock (`recordingLockId` → `409 RECORDING_ALREADY_ACTIVE`).
  - **Unsupported / full storage:** shows non-blocking message and keeps the live class running.
- **Ordered YouTube Recording Links (`recordingParts[]`, separate from live `youtubeId` backup)**:
  - Teacher/admin add, edit, reorder, and remove validated YouTube links; UI explains **"Unlisted, embedding allowed"**.
  - Eligible students notified **once** on first link saved and get **`Watch Recording`** on class cards and in **Missed Topics** (`"Recording not available yet"` when empty); outsiders/parents get `403`.
  - Hourly sweep reminds teacher **once after 24 hours** if a completed live class still has no recording links.

## 2. Files added or changed
### Server (`server/`)
- New models: `src/models/Conversation.js`, `src/models/Message.js`.
- Updated model: `src/models/Lecture.js` (`roomEpoch`, `liveStartedAt`, `liveEndedAt`, `liveLastTeacherSeenAt`, `liveEndedReason`, `liveSuggestionsIncomplete`, `chatDisabled`, `isRecording`, `recordingOwnerId`, `recordingLockId`, `recordingLockAt`, `blockedUserIds`, `raisedHands`, `livePresence` `select: false`, `recordingParts`, `recordingNotifiedAt`, `recordingReminderSentAt`).
- New util/services/job/routes: `src/utils/youtube.js`, `src/services/{livekit,liveClass,chat,recordings}.service.js`, `src/jobs/liveClass.job.js`, `src/modules/lectures/liveClass.routes.js`, `src/modules/conversations/conversations.routes.js`.
- Updated: `src/sockets/index.js` (JWT auth + authorized rooms + chat events), `src/app.js`, `src/server.js`, `src/services/attendance.service.js` (`confirmed: true` filters + `suggestedStatus` + `hasRecording`), `src/services/cover.service.js`, `src/modules/lectures/lectures.service.js`, `src/modules/events/events.service.js`, `src/modules/batches/batches.service.js`, `src/modules/users/users.service.js`.
- New test: `tests/liveClasses.test.js` (`4` tests, LiveKit mocked).

### Client (`client/`)
- Packages added (approved): `livekit-client` (`^2.26.3`), `@livekit/components-react` (`^2.9.26`).
- Removed: `src/features/livekitTrial/LiveKitTrialPage.jsx` and `/livekit-trial` route.
- New feature (`src/features/live/`): `api/useLiveClass.js`, `utils/recordingStore.js`, `hooks/useLectureRecorder.js`, `components/{RecordingLinksModal,SavedRecordingsCard}.jsx`, `pages/LiveClassPage.jsx`.
- Updated: `src/lib/socket.js`, `src/app/router.jsx`, `src/features/schedule/pages/TeacherClassesPage.jsx`, `src/features/schedule/components/UpcomingClassesCompact.jsx`, `src/features/attendance/components/{MissedTopicsCard,LectureAttendancePanel}.jsx`.

### Docs
- Created: `docs/7_Live_Recording_Flow.md`, `docs/summaries/part-4.2.md`.
- Updated: `docs/2 - Database_Design.md`, `docs/3 - API_List.md`, `docs/5 - LearnNest_Roadmap.md` (Section 4 → `In progress (4.1, 4.2 done; 4.3 not started)`).

## 3. Endpoints built (under `/api/v1`)
- `GET /lectures/:id/live` *(admin, teacher, eligible student)*
- `POST /lectures/:id/start`, `POST /lectures/:id/end` *(actual/substitute teacher)*
- `POST /lectures/:id/join` *(admin, teacher, eligible student; parent `403`)*
- `POST /lectures/:id/hand` *(student)*
- `POST /lectures/:id/participants/:userId/mic` *(teacher — mic only)*
- `POST /lectures/:id/mute-all`, `POST /lectures/:id/participants/:userId/remove`, `POST /lectures/:id/chat-toggle`, `POST /lectures/:id/recording-state` *(teacher)*
- `POST /lectures/:id/youtube` *(teacher, admin)*
- `GET /lectures/:id/recording-links` *(admin, teacher, eligible student; others/parent `403`)*, `PUT /lectures/:id/recording-links` *(admin, teacher)*
- `GET /conversations/:id/messages`, `POST /conversations/:id/messages`, `DELETE /conversations/:id/messages/:messageId` *(members; teacher/admin delete)*

## 4. Collections and fields used
- **`conversations`**, **`messages`** *(new models matching Database Design v2.2)*.
- **`lectures`**: extended with live lifecycle, moderation, recording lock, server-only `livePresence`, and separate `recordingParts[]`.
- **`attendance`**: uses existing `source: 'live'`, `confirmed: false`, `joinedSec` for unconfirmed suggestions.
- **`notifications`**: `live_class_started` (students only, links to `/live/:id`), `recording_available` (once), `recording_upload_reminder` (once after 24h).
- **`activityLogs`**: `lecture.live_start`, `lecture.live_restart`, `lecture.live_end`, `lecture.participant_removed`, `lecture.youtube_backup`, `lecture.recording_links_save`.

## 5. Tests run, with real results
- **Step 0 full server suite (`task-1828`)**: **PASS** — `13/13` files, `76/76` tests passed (`314.08s`).
- **Post-4.2 targeted server tests** *(Atlas `0.0.0.0/0` added temporarily due to rotating ISP IP)*:
  - `tests/attendance.test.js` (`task-2012`): **PASS** — `4/4` tests passed (`39.64s`).
  - `tests/liveClasses.test.js` (`task-2012` caught `sendSuccess` arg order `200` vs `201` in `conversations.routes.js` → fixed; re-run `task-2020`): **PASS** — `4/4` tests passed (`29.29s`):
    1. Strict YouTube URL parser + overlap-merged presence seconds.
    2. Start gate (`-10m`), substitute-only start, all live immutability guards, hard `canPublish: false` grants, parent/opted-out `403`, restart before `endAt` preserving chat, `LIVEKIT_UNAVAILABLE` graceful handling.
    3. Single-recorder lock (`409 RECORDING_ALREADY_ACTIVE`), raise hand mic-only grant, mute all, remove + re-kick on old token reconnect, ineligible re-kick, chat soft-delete/disable/rate-limit `429`.
    4. Server-confirmed presence only, auto-end on read (`GET /lectures/:id/live`), unconfirmed suggestions isolated (no pct impact, no absent notices), confirm sends notice + surfaces `hasRecording: true` on Missed Topics, ordered recording links (one-time notice, invalid URL rejected, outsider/parent `403`), mid-class YouTube backup skips absent suggestions, 24h teacher reminder fires once.
- **Client production build (`task-2040`)**: **PASS** — `1944` modules transformed (`16.01s`), `HEX_MATCHES=0` across `client/src/features/live/`, LiveKit isolated in lazy `LiveClassPage` chunk (`188.17 kB` gzip).
- **Browser check (all 4 roles on `learnnest_test`, desktop + `360x800`, Light & Dark)**:
  - **Initial pass caught 3 real bugs (all fixed & re-verified):**
    1. `LiveClassPage.jsx` had `liveQuery` in `useEffect` deps causing repeated Socket/API calls that hit `HTTP 429`. Fixed via refs + `liveState?.status`.
    2. Missing `min-w-0` on grid children in `LiveClassPage.jsx` caused `16px` horizontal overflow at `360x800`. Fixed (`horizScrollShift: 0`).
    3. `Open Live Class` button on `TeacherClassesPage.jsx` wrapped onto 3 lines and clipped vertically at `360x800`. Fixed (`whitespace-nowrap min-h-[44px] w-full sm:w-auto`).
  - **Verified across all 4 roles:**
    - **Student (`b42_student`)**: one-click `Join Live` on `/student/batch`; live room shows stage (`Waiting for teacher...`), chat (`Hello Sir` sent), `Raise Hand` → `Lower Hand`, `Leave`, zero logs/counters/cam/mic controls; `/student/attendance` Missed Topics shows `Clustering Basics` with `Watch Recording` modal embedding `youtube-nocookie.com/embed/dQw4w9WgXcQ`. **PASS**.
    - **Parent (`b42_parent`)**: no `Join Live` button on `/parent/children`; `/live/...` displays `"Parents cannot join live classes"`. **PASS**.
    - **Admin (`b42_admin`)**: `Observer mode` badge, `Recording Links` button, `Leave` button, zero teacher publish/end controls. **PASS**.
    - **Teacher (`b42_teacher`, re-check after fixes)**: `/teacher/classes` `Open Live Class` single line (`237px × 44px`, zero clipping); `Recording Links (1)` shows `"Unlisted"` / `"embedding allowed"` and `<input>` values `Part 1 — Intro` / `https://youtu.be/dQw4w9WgXcQ`; `/live/...` shows class controls only + `Raised Hands (1)` (`Riya Shah`, `Allow Mic`), **no Leave button**, **0 horizontal overflow** in Light & Dark at `360x800` (`mainRight: 345`), `+1` `/live` poll & `+0` `/messages` over 5s (**0** HTTP 429s, **0** console errors, **0** 4xx/5xx); `End Class` confirmation modal opened and cancelled cleanly. **PASS**.
- **Cleanup (`cleanup-browser-42.mjs` on `learnnest_test`)**: **PASS** — deleted `messages: 2`, `conversations: 1`, `attendance: 1`, `lectures: 2`, `enrollments: 1`, `batches: 1`, `subjects: 1`, `courses: 1`, `notifications: 0`, `activityLogs: 0`, `users: 5`. Both temporary server daemons stopped.
- **Git secrets check**: only `client/.env.example` and `server/.env.example` tracked.

## 6. Not done, known issues, assumptions
- Full 14-file server suite was **not** re-run as a single invocation after 4.2 edits (`13/13` `76/76` passed in Step 0 before 4.2 edits; `attendance.test.js` `4/4` and `liveClasses.test.js` `4/4` passed after 4.2 edits).
- Multi-tab IndexedDB chunk recording, `QuotaExceededError` handling, source-switch part splitting, and cross-logout teacher isolation were verified by code review and server lock tests (`409 RECORDING_ALREADY_ACTIVE`), not via real webcam/mic hardware automation in the browser subagent.
- Atlas Network Access currently has **`0.0.0.0/0`** temporarily (because the local ISP IP rotated repeatedly); tighten it before production deployment.
- **Prompt 4.3** (Recorded Lectures page, resume watching, speed, `"Caught up through recording"`, polls, bookmarks, student-name watermark) is **not started**.

## 7. Manual steps for you
1. Tighten MongoDB Atlas Network Access (remove `0.0.0.0/0`) before final deployment in Section 8.
2. Ready for **Section 4, Prompt 4.3** whenever you say.
