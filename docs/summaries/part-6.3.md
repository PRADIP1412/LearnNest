# Part 6.3 Summary — Revision Loop & AI Features (I1–I4)

## 1. Features done (IDs)
- **Step 0 — Baseline Full Suite (`20/20` files, `100/100` tests)**:
  - First run (`task-3094`) passed `19/20` (`99/100`) and caught a real TTL bug in `server/src/services/email.service.js`: `getExpiryDate()` and the hourly password-reset counter used mocked `getNow()` (`2026-08-10` in the test), so MongoDB's real-time TTL monitor (`2026-12-27`) deleted `email_daily:2026-08-10` mid-test.
  - Fixed both TTL calculations to use `Math.max(Date.now(), now.getTime())`.
  - Re-run (`task-3109`): **PASS — `20/20` test files, `100/100` tests** in one single run (`613.96s`) before writing any 6.3 code.
- **Compliance & Scope Update (Std 1–12)**:
  - Documented across `docs/2 - Database_Design.md`, `docs/4 - LearnNest_Project_Rules.md`, `docs/5 - LearnNest_Roadmap.md`, and `README.md` that the institute teaches **Std 1–12**, and **AI features are NOT for school students under Google's terms**.
  - **`settings.aiEnabled` defaults to `false` (OFF)** and gates **ALL** Gemini uses — including **syllabus PDF extraction**, student AI chat, and teacher AI question drafts. When OFF, nothing is sent to Gemini and manual entry still works.
  - **Student AI chat retains the strict 18+ gate** by date of birth (missing DOB or age `< 18` → `403 AI_AGE_RESTRICTED`).
- **Pre-migration (`server/scripts/migrateApproveManualQuestions.js`)**:
  - Idempotent script confirmed `remainingUnapprovedManual: 0` on both `learnnest` and `learnnest_test` (leaving `source: 'ai'` drafts untouched) before enforcing `approved === true`.
- **I1 & I2 — Revision Loop (No AI)**:
  - `RevisionItem` collection (`studentId`, `batchId`, `subjectId`, `topicId`, `wrongCount`, `doubtCount`, `level`, `mastered`, `lastResult`, `lastReviewedAt`, `nextRevisionAt`).
  - Weak topics computed from **closed**, published, non-offline, non-revision tests (excluding voided questions) plus topic doubts; recalculates cleanly after regrade or voiding (lazy sync on read).
  - **First due strictly after 2 days (no "Practice now").** Spaced repetition progression: `2 → 4 → 7 → 15 days → mastered`; wrong resets to `level: 0` (`+2 days`).
  - `POST /revision/quiz`: strictly **one open revision quiz per student** (`409 REVISION_QUIZ_OPEN`); excludes **all** questions in any draft or unclosed test AND all unapproved AI drafts; `kind: 'revision'` excluded from ranks, leaderboards, and streaks. Fewer than `3` safe questions returns matching notes and recorded lectures instead.
  - Teacher/Admin view aggregates weak topics per batch with one-click **"Create DPP"** (`POST /revision/dpp`, approved questions only).
- **I3 & I4 — Central AI Service, Safety & Question Drafts**:
  - Single central gateway `server/src/services/ai.service.js` enforcing `settings.aiEnabled` (`503 AI_DISABLED`), timeout (`30s`), `2` retries on transient `429`/`5xx`/network errors, atomic quotas in `counters` (with safe TTLs using `Math.max(Date.now(), now)`), and zero PII/key logging.
  - **Official Helpline Verification:** Checked against official Government of India sources:
    - **Tele-MANAS: `14416`** (`https://telemanas.mohfw.gov.in/`, MoHFW, 24/7 toll-free).
    - **Emergency: `112`** (`https://112.gov.in/`, MHA, pan-India ERSS).
  - **Student AI Chat (`POST /ai/chat`)**: 18+ DOB gate, blocked during active `in_progress` test (`403 AI_BLOCKED_DURING_TEST`), per-student (`20`/day) & global (`200`/day) limits, zero PII sent, client `system` role rejected (`400`), distress messages return **only Tele-MANAS `14416` & emergency `112`** before calling Gemini, and model `systemInstruction` also directs distress handling in **any language** using only those two numbers. Safe plain-text UI, *"may be wrong"* note, and **"Ask teacher"** link prefilling `/student/doubts`.
  - **Teacher AI Question Drafts (`POST /ai/questions`)**: max `10`, daily cap (`20`/day), strict Zod schema, server-side option shuffling preserving `correct` ObjectIds, duplicate check against DB & batch, saved with `source: 'ai', approved: false`.
  - **Hard approval gate**: `validateTestItems` in `tests.service.js` now strictly rejects `!q.approved` (`400 QUESTION_NOT_APPROVED`) so unapproved drafts can never enter any test, daily quiz, DPP, or revision quiz. Added `POST /questions/:id/approve` and `Pending Approval (AI Drafts)` filter in `QuestionBankPage.jsx`.
- **Prompt 6.4 Readiness**: No English-only or monolithic syllabus assumptions introduced; revision resource queries use `Material` and `Lecture` by `subjectId` + `topicId`.

## 2. Files added or changed
### Server (`server/`)
- New model: `src/models/RevisionItem.js`.
- New script: `scripts/migrateApproveManualQuestions.js`.
- New services: `src/services/ai.service.js`, `src/services/revision.service.js`.
- New routes: `src/modules/ai/ai.routes.js`, `src/modules/revision/revision.routes.js`.
- New test: `tests/revisionAndAi.test.js` (`4` tests).
- Updated: `src/models/Setting.js`, `src/services/settings.service.js`, `src/modules/settings/settings.routes.js`, `src/services/syllabusAi.service.js`, `src/modules/subjects/subjects.service.js`, `src/services/tests.service.js`, `src/services/questions.service.js`, `src/modules/questions/questions.routes.js`, `src/services/email.service.js` (Step 0 TTL fix), `src/app.js`, `tests/syllabus.test.js`.

### Client (`client/`)
- New hook: `src/features/ai/api/useAiAndRevision.js`.
- New component: `src/features/ai/components/AiQuestionDraftModal.jsx`.
- New pages: `src/features/ai/pages/RevisionPage.jsx`, `src/features/ai/pages/AiTutorPage.jsx`.
- Updated: `src/app/layouts/{Student,Teacher,Admin}Layout.jsx`, `src/app/router.jsx`, `src/features/comms/pages/AdminSettingsPage.jsx`, `src/features/tests/pages/QuestionBankPage.jsx`.

### Docs
- Updated: `docs/2 - Database_Design.md`, `docs/3 - API_List.md`, `docs/4 - LearnNest_Project_Rules.md`, `docs/5 - LearnNest_Roadmap.md` (**Section 6 → Done**), `README.md`.
- Created: `docs/summaries/part-6.3.md`.

## 3. Endpoints built (under `/api/v1`)
- `GET /revision`, `POST /revision/quiz`, `POST /revision/dpp`
- `GET /ai/status`, `POST /ai/chat`, `POST /ai/questions`
- `POST /questions/:id/approve` *(+ `approved` & `source` query filters on `GET /questions`)*
- `PATCH /settings` *(extended with `aiEnabled` default `false`, `aiDailyLimit`, `aiChatStudentDailyLimit`, `aiChatGlobalDailyLimit`, `aiQuestionGenDailyLimit`)*

## 4. Collections and fields used
- **`revisionItems`**: `studentId`, `batchId`, `subjectId`, `topicId`, `wrongCount`, `doubtCount`, `level`, `mastered`, `lastResult`, `lastReviewedAt`, `nextRevisionAt`, `signalVersion`.
- **`settings`**: `aiEnabled` (`false`), `aiDailyLimit` (`50`), `aiChatStudentDailyLimit` (`20`), `aiChatGlobalDailyLimit` (`200`), `aiQuestionGenDailyLimit` (`20`).
- **`counters`**: `ai_chat_student:*`, `ai_chat_global:*`, `ai_qgen:*`, `ai_syllabus:*`.

## 5. Tests run, with real results
- **Step 0 full server suite (`task-3109`)**: **PASS** — `20/20` files, `100/100` tests (`613.96s`) after fixing the TTL `expiresAt` bug in `email.service.js`.
- **Idempotent migration (`migrateApproveManualQuestions.js`)**: **PASS** — `remainingUnapprovedManual: 0` on `learnnest` and `learnnest_test`.
- **`server/tests/syllabus.test.js` (`task-3190`)**: **PASS** — `5/5` (`20.01s`), confirming default `aiEnabled: false` blocks syllabus extraction (`503 AI_DISABLED`, `0` Gemini calls).
- **`server/tests/revisionAndAi.test.js` (`task-3213`)**: **PASS** — `4/4` (`25.58s`) after fixing `assertQuestionBankSubjectAccess` in `questions.service.js` and test payload shape (`attempt.id` + `{ updates: [...] }`):
  - Pure helpers: `2 → 4 → 7 → 15 → mastered`, wrong reset, IST 18+ age boundaries.
  - Revision loop: closed tests only, void recalc, first due `+2d` (no Practice now), `<3` safe Qs fallback resources, 1 open quiz (`409`), draft/unclosed & unapproved excluded, teacher DPP, excluded from streaks/boards.
  - AI switch default OFF, 18+ DOB gate, client `system` rejected (`400`), distress reply ONLY `14416` & `112`, zero PII sent, transient `503` retry, per-student limit (`429`), active-test block (`403`).
  - Question drafts: max `10`, duplicate skip, shuffled options retaining `correct` ID, saved `approved: false`, hard block (`400 QUESTION_NOT_APPROVED`) until approved.
- **Real Gemini smoke checks (`smoke-real-ai-63.mjs`, made-up data only, `learnnest_test`)**: **PASS** — `model: "gemini-3.5-flash-lite"`, chat replied cleanly (`ok: true`), question gen saved `2` unapproved drafts (`approved: false`, `ok: true`), cleaned up and reset `aiEnabled` back to default OFF.
- **Client production build (`task-3183`)**: **PASS** — `1979` modules (`11.57s`), `HEX_CHECK=0` in `client/src/features/ai/`.
- **Browser check (all 4 roles on `learnnest_test`, Light & Dark, `1280×800` & `360×800`)**: **PASS** — `0` console errors, `0` unexpected `4xx/5xx`, zero horizontal overflow (`final_step_72.png` reviewed visually):
  - Student (`b63_student`): `Revision Loop` enabled & `AI Study Tutor` hidden in nav; `/student/ai-tutor` shows unavailable message with 0 inputs; `/student/revision` shows `Due Now: 1`, `Light Reflection`, enabled `Start Due Revision Quiz`.
  - Parent (`b63_parent`): no `Revision Loop` / `AI Study Tutor` links; `/student/revision` redirects to `/parent`.
  - Teacher (`b63_teacher`): `/teacher/revision` shows `STD10-A` → `Light Reflection` (`1 student · 2 wrong · 1 doubt`) + `Create DPP`; `/teacher/questions` hides `Generate with AI` and shows `AI Draft` + `Pending Approval` + `Approve`.
  - Admin (`b63_admin`): `/admin/revision` clean; `/admin/settings` shows `AI Features (Off by Default)` with Std 1–12 / Google terms warning, checkbox unchecked, and limits (`50`, `20`, `200`, `20`).
- **Cleanup (`cleanup-browser-63.mjs` on `learnnest_test`)**: **PASS** — deleted `revisionItems: 1`, `doubts: 1`, `attempts: 1`, `tests: 1`, `questions: 4`, `enrollments: 1`, `batches: 1`, `subjects: 1`, `courses: 1`, `settings: 1`, `counters: 0`, `users: 4`. Both temporary daemons stopped.
- **Git secrets check**: only `client/.env.example` and `server/.env.example` tracked.

## 6. Not done, known issues, assumptions
- Full `21`-file server suite was **not** re-run as one invocation after 6.3 edits (Step 0 passed `20/20` `100/100` before edits; `revisionAndAi.test.js` `4/4` and `syllabus.test.js` `5/5` passed after edits).
- **Section 6 (Doubts, communication and AI) is complete.** Prompt **6.4** (library import: `medium`, per-unit syllabus files, subject books) and Section **7** are not started.

## 7. Manual steps for you
1. Tighten MongoDB Atlas Network Access (remove `0.0.0.0/0`) before production deployment in Section 8.
2. Ready for **Prompt 6.4** (library import from `FILE_INDEX.csv`) or **Section 7** whenever you say.
