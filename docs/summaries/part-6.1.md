# Part 6.1 Summary — Doubts, Batch & Direct Chats, Moderation & Report Review (H1, H2, H3, H5)

## 1. Features done (IDs)
- **Step 0 — Baseline Full Suite & Index Migration**:
  - Created and ran idempotent `server/scripts/migrateTestsDailyIndex.js` twice against `learnnest`: confirmed legacy `batchIds_1_date_1` index absent (`droppedLegacy: false`, `stillHasLegacy: false`) and partial unique index `batchIds_1_subjectId_1_date_1` present (`hasNewUniqueIndex: true`).
  - Added `hookTimeout: 30000` to `server/vitest.config.js` after `tests/liveClasses.test.js` timed out in `beforeAll` at the default `10000ms` timeout.
  - Full server suite (`task-2672`): **PASS — `18/18` test files, `93/93` tests** in one single run (`586.15s`).
- **H1 & H2 — Doubts (`doubts` collection)**:
  - Student asks a doubt with plain text and up to 3 private JPG/PNG images (`<= 5 MB` each), subject, and optional topic.
  - **"Ask about this"** entry points wired into Missed Topics (`MissedTopicsCard.jsx`), Recorded Lectures (`WatchRecordingPage.jsx`), and closed-test review (`TestReviewPage.jsx`, hidden whenever `answerWithheldReason` is present).
  - **Correction #7:** `POST /doubts` blocks (`403 QUESTION_IN_OPEN_TEST`) asking about any question currently inside an open test eligible for that student (reusing `getQuestionIdsInOpenTestsForStudent`).
  - Auto-assigned to the active subject teacher. Editable by the student **only before the first reply**.
  - Teacher reply marks doubt `answered`; student follow-up moves it back to `assigned` (or `pending` if unassigned).
  - **Correction #1:** 7-day quiet auto-resolve cron (`02:45 IST`, plus lazy check) auto-resolves **only `status: 'answered'`** doubts, never `pending` or `assigned`. A student follow-up on a `resolved` doubt **reopens it** and clears `resolvedAt` / `autoResolved`.
  - **Correction #2:** Updating `batch.teaching` moves open doubts — **including `answered` doubts** — to the new teacher so follow-ups never route to the old teacher.
  - **Correction #6:** **Only the doubt's owner (`studentId`)** can mark a reply helpful (`403` for admin/teacher); owner **or** admin can resolve (`403` for teacher).
  - Private to student, assigned teacher, and admin. Admin can reassign to a qualified teacher and filter by `48h+ unanswered` and `teacher on leave`. Teacher queue sorted oldest first.
- **H3 & H5 — Batch Group Chats, Direct Chats, Moderation & Report Review**:
  - Batch group chats (current enrolled members and teaching teachers) and direct Student–Teacher / Parent–Teacher chats only where an active teaching relationship exists. **No student-to-student private chats (`403 NO_STUDENT_DM`).**
  - **Relationship-end matrix (Confirmation #4):**
    - Batch group & unlinked parent on PT direct chat → **removed from access (`403`)**.
    - Direct ST chat (or PT chat after student leaves/teacher reassigned) → **read-only history**.
  - **Correction #3:** Students joining a batch see group messages **only from their joining date** (`createdAt >= istMinutesToUTC(enrollment.from, 0)`).
  - Teacher controls on batch groups: toggle `teachersOnly`, mute/unmute student, delete messages.
  - **Correction #4:** In direct chats, teachers **cannot** delete another person's messages (`403`). Admins may delete reported messages in direct chats (either via `DELETE /conversations/:id/messages/:messageId` or `PATCH /conversations/reports/:messageId`) while remaining blocked from unreported private DMs. Deleted and reported messages preserve `deletedTextBackup` and `deletedFileBackup` (`select: false`) for admin review.
  - **Correction #5:** Reporter identity (`reports[].reporterId`, `select: false`) is visible **only to admin**. Teachers get `403` on `/conversations/reports` and cannot see or close reports. Admin review shows a **±2-message limited context window** (max 5 total, Confirmation #3).
  - Private JPG/PNG/PDF attachments (`<= 5 MB`), verified server-side with expiring links; orphan sweep covers `Doubt` and `Message` (`deletedFileBackup` included).
  - Cursor paging (`?before=`), reconnect catch-up (`?after=`), Socket.IO rooms (`chat:join` / `chat:leave`), rate limit (`5` messages per `10s`), plain text only, and **one `chat_unread` notification per unread conversation** (not per message) until marked read.

## 2. Files added or changed
### Server (`server/`)
- New model: `src/models/Doubt.js`.
- New script: `scripts/migrateTestsDailyIndex.js`.
- New service: `src/services/doubts.service.js`.
- New route: `src/modules/doubts/doubts.routes.js`.
- New test: `tests/doubtsAndChats.test.js` (`2` comprehensive integration tests).
- Updated: `vitest.config.js` (`hookTimeout: 30000`), `src/models/Conversation.js`, `src/models/Message.js`, `src/services/chat.service.js`, `src/modules/conversations/conversations.routes.js`, `src/services/studyFiles.service.js`, `src/modules/uploads/uploads.validation.js`, `src/modules/uploads/uploads.service.js`, `src/services/assignments.service.js`, `src/modules/batches/batches.service.js`, `src/sockets/index.js`, `src/jobs/studyReminders.job.js`, `src/app.js`.

### Client (`client/`)
- New API hook: `src/features/doubts/api/useDoubts.js`.
- New pages: `src/features/doubts/pages/DoubtsPage.jsx`, `src/features/doubts/pages/DoubtDetailPage.jsx`, `src/features/messages/pages/MessagesPage.jsx`.
- Updated: `src/features/attendance/components/MissedTopicsCard.jsx`, `src/features/live/pages/WatchRecordingPage.jsx`, `src/features/tests/pages/TestReviewPage.jsx`, `src/app/router.jsx`, `src/app/layouts/{Admin,Teacher,Student,Parent}Layout.jsx`.

### Docs
- Updated: `docs/2 - Database_Design.md`, `docs/3 - API_List.md`, `docs/5 - LearnNest_Roadmap.md` (`Section 6` → in progress: 6.1 done; 6.2 & 6.3 not started).
- Created: `docs/summaries/part-6.1.md`.

## 3. Endpoints built (under `/api/v1`)
- **Doubts (`/doubts`)**: `GET /doubts`, `POST /doubts`, `GET /doubts/:id`, `PATCH /doubts/:id`, `POST /doubts/:id/replies`, `POST /doubts/:id/replies/:replyId/helpful`, `POST /doubts/:id/resolve`, `POST /doubts/:id/reassign`, `GET /doubts/:id/images/:imageId`.
- **Conversations (`/conversations`)**: `GET /conversations`, `GET /conversations/contacts`, `POST /conversations`, `GET /conversations/:id/messages` (`?before=`, `?after=`), `POST /conversations/:id/messages`, `POST /conversations/:id/read`, `POST /conversations/:id/settings`, `POST /conversations/:id/mute`, `POST /conversations/:id/messages/:messageId/report`, `GET /conversations/:id/messages/:messageId/file`, `DELETE /conversations/:id/messages/:messageId`, `GET /conversations/reports` *(admin only)*, `PATCH /conversations/reports/:messageId` *(admin only)*.

## 4. Collections and fields used
- **`doubts`**: `studentId`, `batchId`, `subjectId`, `topicId`, `title`, `text`, `images[]` (max 3 private JPG/PNG), `assignedTo`, `assignedAt`, `status` (`pending|assigned|answered|resolved`), `replies[]`, `helpfulReplyId`, `resolvedAt`, `autoResolved`, source refs (`lectureId`, `recordingId`, `questionId`).
- **`conversations`**: added `teachersOnly`, `mutedStudentIds[]`, `reads[].seq`.
- **`messages`**: added `deletedTextBackup`, `deletedFileBackup`, `deletedBy`, `deletedAt`, `reports[]`, `reportStatus`, `reviewedBy`, `reviewedAt` (backups & `reports` use `select: false`).

## 5. Tests run, with real results
- **Step 0 index migration (`server/scripts/migrateTestsDailyIndex.js`)**: **PASS** — legacy `batchIds_1_date_1` absent, new `batchIds_1_subjectId_1_date_1` unique partial index present on `learnnest`.
- **Step 0 full server suite (`task-2672`)**: **PASS** — `18/18` test files, `93/93` tests (`586.15s`).
- **`server/tests/doubtsAndChats.test.js` (`task-2789`)**: **PASS** — `2/2` tests (`28.10s`):
  1. Doubts: auto-assign, privacy, edit-before-reply, owner-only helpful/resolve (#6), 48h unanswered flag, 7d answered-only auto-resolve + reopen (#1), teacher change moves answered doubts (#2), open-test block (#7), teacher-on-leave filter.
  2. Chats: NO student-to-student DM, join-date floor (#3), relationship-end matrix (parent unlink removed, student leave removes batch group & sets ST DM read-only), direct delete blocked for teacher + backup kept for admin (#4), admin-only reports (#5), rate limit, unread notice dedupe (`1` notification across 3 messages), `?after=` reconnect catch-up.
  - *Bugs caught & fixed during verification:*
    1. Mongoose `timestamps: true` ignored `createdAt` overrides in `Message.updateOne`; switched test setup to `Message.collection.updateOne`.
    2. Increased the chats test timeout from `30000ms` to `60000ms` (remote Atlas latency).
    3. `deleteConversationMessage` in `server/src/services/chat.service.js` returned `403` when an **admin** deleted a reported message inside a direct chat because `resolveConversationAccess` required membership. Fixed so admins may delete **reported** messages in direct chats (while staying blocked from unreported private DMs), and `deletedTextBackup` / `deletedFileBackup` are written only when `!existing.deleted`.
- **Real Private Cloudinary Upload Check (`verify-real-61-uploads.mjs`, `task-2754`)**: **PASS** — `2/2`:
  - `doubt_image` PNG (`image/png`, `HTTP 200`, `deleted: true`).
  - `chat_file` PDF (`application/pdf`, `HTTP 200`, `deleted: true`).
- **Client production build (`task-2757`)**: **PASS** — `1966` modules transformed (`17.62s`), `HEX_CHECK=0` across `client/src/features/doubts/` and `client/src/features/messages/`.
- **Browser check (all 4 roles on `learnnest_test`, Light & Dark, `1280×800` & `360×800`)**: **PASS** — `0` console errors, `0` unexpected failed network requests (only initial unauthenticated `GET /api/v1/me` → `401` on `/login`), zero horizontal overflow on all roles (`final_step_47.png` reviewed visually: Admin Reports tab at `360×800` Dark mode renders cleanly):
  - **Student (`b61_student`)**: `/student/doubts` (`48h+ Unanswered` badge), `/doubts/:id` (`Edit` + `Mark Resolved`), `/student/messages` (`BCA-DM-61 Group`, both messages, `New Chat` shows teacher only — NO student DM).
  - **Parent (`b61_parent`)**: NO `Doubts` nav link; `/parent/messages` (`New Chat` shows `Prof. Arjun Mehta (teacher · re: Riya Shah)`); `/student/doubts` redirects to `/parent`.
  - **Teacher (`b61_teacher`)**: `/teacher/doubts` (oldest-first queue + `48h+ unanswered` filter), `/doubts/:id` (NO `Mark Resolved`, NO `Helpful`), `/teacher/messages` (`Teachers only`, `Mute Student`, `Delete message`; NO `Reports` tab).
  - **Admin (`b61_admin`)**: `/admin/doubts` (`All Statuses`, `48h+ unanswered`, `Teacher on leave`), `/doubts/:id` (`Reassign`, `Mark Resolved`), `/admin/messages` `Reports` tab (`Reported by Prof. Arjun Mehta`, `Limited context (±2 messages)`, `Dismiss`, `Delete Message`).
- **Cleanup (`cleanup-browser-61.mjs` on `learnnest_test`)**: **PASS** — deleted `doubts: 1`, `messages: 2`, `conversations: 1`, `enrollments: 1`, `batches: 1`, `subjects: 1`, `courses: 1`, `notifications: 0`, `activityLogs: 0`, `users: 4`. Both temporary daemons stopped.
- **Git secrets check**: only `client/.env.example` and `server/.env.example` tracked.

## 6. Not done, known issues, assumptions
- Full `19`-file server suite was **not** re-run as one invocation after 6.1 edits (Step 0 passed `18/18` `93/93` before edits; `doubtsAndChats.test.js` passed `2/2` after the `chat.service.js` fix).
- `page.evaluate` is restricted in the browser runner, so horizontal overflow at `360×800` was confirmed via element `boundingBox()` widths, child `maxRight`, horizontal wheel delta (`beforeX/afterX = 0`), and visual inspection of `final_step_47.png`.
- **Section 6.1 is complete.** **6.2** (announcements, notifications, tickets) and **6.3** (AI & revision loop) are not started.

## 7. Manual steps for you
1. Tighten MongoDB Atlas Network Access (remove `0.0.0.0/0`) before production deployment in Section 8.
2. Ready for **Section 6, Prompt 6.2** whenever you say.
