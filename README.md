# LearnNest

Smart tuition management system built with the MERN stack (JavaScript only) for a single institute teaching **Std 1–12** (English & Gujarati mediums), with five roles: `admin`, `accountant`, `teacher`, `student`, and `parent`.

> **AI Compliance Note:** LearnNest teaches Std 1–12. Under Google's terms, AI features are not for school students, so **`aiEnabled` defaults to OFF (`false`)** and gates every Gemini integration (syllabus extraction, student tutor chat, and teacher question drafts). Manual entry works with AI off. When enabled by an administrator, student AI chat is strictly gated to learners aged **18+** by date of birth.

## Key Features

- **Accounts, Roles & Admissions (`A1–A6`):** Single login with role-scoped dashboards, forced first-login password change, forgot/reset password (multi-sibling shared email safe), logout from all devices, profiles/avatars, and online admission requests with admin approval.
- **Students & Teachers (`B1–B6`, `C1–C4`):** Atomic student IDs (`LN2026-0001`), private expiring documents, guardian consent, academic history across years, promotion/withdrawal, private teacher remarks, availability/workload, leave requests, and substitute assignment with clash locking.
- **Academics, Library & Schedule (`D1–D4`):** Courses by standard/stream/medium, subjects with units/topics/books & private unit PDFs (`1,268` imported library PDFs), batches with capacity & transfer, effective-dated weekly timetable, calendar blocking events, lazy lecture generation, syllabus sync, and completion forecast.
- **Attendance, Live Classes & Recordings (`E1–E4`, `F1–F7`):** Per-lecture attendance with 48-hour teacher edit window, subject-wise percentages, absent/low-attendance alerts, missed topics, LiveKit live classrooms (camera, screen share, raise hand, mic-only grant, chat, polls, YouTube backup), browser recording with IndexedDB recovery, and recorded lectures with resume, speed, bookmarks, and student watermark.
- **Study, Tests & Revision Loop (`G1–G9`, `I1–I4`):** Notes/formula sheets/previous year papers (`pyq`), assignments & grading, question bank with CSV import, timed tests (autosave, shuffling, negative marking, regrading), daily quizzes with streaks, DPPs, offline exam marks, leaderboards, PDF report cards, and the Doubt-to-Revision spaced practice loop.
- **Doubts, Comms & Fees (`H1–H7`, `J1–J7`):** Doubt queue with images & replies, batch/direct chats (Socket.IO), announcements, real-time notification centre, Brevo email alerts with daily cap & security reserve, inquiries/complaints, batch fee plans, instalments, concessions, IST late fines, offline payments & reversals, Razorpay test-mode checkout + webhook, unallocated review, PDF receipts, reminders, and collection reports.
- **Dashboards, Search & Reports (`K1–K9`):** Role dashboards with Chart.js analytics, global search (Gujarati/Hindi safe), chunked CSV student import, UTF-8 BOM CSV exports (formula-injection safe), institute settings/branding/logo, public landing page, Light/Dark/System themes, responsive `360px` layout, keyboard focus traps, and activity logs.
- **Post-v1.0 Enhancements (`enhancements` branch — `FE2–FE7`, `FE9` accountant, `FE10`, `FE12` PWA/ID card):** Similar solved doubts (`SharedDoubt`), doubt response times, chapter learning paths, video markers, live XP/badges/batch competitions, PTM slot booking, Student ID cards with opaque QR verification, static-only installable PWA, numerical/fill-in-the-blank/descriptive sectioned exams with manual marking, deny-by-default `accountant` role, teacher salary records + PDF slips + live performance metrics, Razorpay test-mode refunds (admin only, live preview, timeout reconciliation, dashboard refund flagging), and daily gzip + AES-256-GCM encrypted MongoDB backups to private Cloudinary raw chunks + encrypted manifest (`restoreBackup.js`). *(FE1 live whiteboard/PDF sharing moved to future scope.)*

## Folder Structure

```text
LearnNest/
  docs/                 Design docs, checklists, roadmap, and part summaries
  client/               React 19 + Vite 6 + Tailwind CSS v4 frontend
    vercel.json         SPA rewrite & npm ci build configuration
    src/
      app/              Router, providers, role layouts, Skip link
      components/ui/    Shared accessible design-system components
      features/         Feature modules (pages, components, API hooks)
      lib/              Axios (60s timeout, no write retry), Socket.IO, helpers
  server/               Node.js 24 + Express 5 + Mongoose 9 + Socket.IO backend
    src/
      config/           Zod env loader, test DB safety guard, MongoDB connection
      models/           30 Mongoose schemas with indexes
      middlewares/      Auth, role guard, rate limiters, central error handler
      jobs/             Cron tasks & DB-locked daily startup catch-up
      services/         Business logic & external adapters
      modules/          Feature REST routes, controllers, validations
      sockets/          JWT-authenticated Socket.IO rooms & chat
    scripts/            checkServices, seedAdmin, ensureIndexes, checkIntegrity, seedDemo, restoreBackup
    tests/              Vitest + Supertest integration & security suites
  render.yaml           Render Blueprint (Node 24, npm ci, /api/v1/health)
```

## Prerequisites & Local Setup

- **Node.js:** `24.x` LTS (pinned in `.nvmrc` and `package.json` `engines`)
- **MongoDB Atlas:** Separate databases for production (`learnnest`), tests (`learnnest_test`), and demo (`learnnest_demo`)

1. Install dependencies using lockfiles:
   ```bash
   npm ci
   npm ci --prefix server
   npm ci --prefix client
   ```
2. Copy `server/.env.example` → `server/.env` and `client/.env.example` → `client/.env`, then fill in your own values (never commit `.env`).
3. Verify services and indexes:
   ```bash
   npm run check:services
   npm run ensure:indexes --prefix server
   npm run check:integrity --prefix server
   ```
4. Seed the initial admin account (only needed once when no admin exists):
   ```bash
   npm run seed:admin
   ```

## Scripts

- `npm run dev` — Run API (`http://localhost:5000`) and client (`http://localhost:5173`) together
- `npm run build` — Build `client/dist` for production
- `npm run test` — Run the full Vitest + Supertest suite on `MONGODB_URI_TEST`
- `npm run check:services` — Verify MongoDB (incl. transaction), Cloudinary, Razorpay, Brevo, Gemini, and LiveKit
- `npm run ensure:indexes --prefix server` — Non-destructively create/verify indexes across all 30 models (`createIndexes()`)
- `npm run check:integrity --prefix server` — Structurally read-only DB integrity check (driver write methods blocked; covers v1.0 + Section 9 collections)
- `node server/scripts/restoreBackup.js --source-db learnnest --target-db <empty_new_db>` — Restores an encrypted backup directly from Cloudinary `manifest.enc` into an empty non-`learnnest` database (no `--drop-target`)
- `node server/scripts/seedDemo.js` — Repeatable demo dataset strictly for `learnnest_demo` (`@example.com`, no real emails, no hardcoded password; covers v1.0 + Section 9)

## Deployment Overview (Render + Vercel)

### Backend — Render (`render.yaml`)
- **Root Directory:** `server` | **Node Version:** `24`
- **Build Command:** `npm ci` | **Start Command:** `npm start`
- **Health Check Path:** `/api/v1/health` (set up a free UptimeRobot / cron-job.org ping every 10–14 min to reduce cold starts)
- **Webhook Route:** `POST /api/v1/payments/webhook` (raw body before JSON parser, exempt from normal rate limit; subscribe to `payment.captured`, `order.paid`, `payment.failed`, `refund.created`, `refund.processed`, `refund.failed`)
- **Required Env Vars (names only):** `NODE_ENV=production`, `NODE_VERSION=24`, `CLIENT_URL` (exact Vercel origin, no trailing slash), `MONGODB_URI` (`/learnnest`), `JWT_SECRET` (new 64-byte random hex), `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`, `RAZORPAY_KEY_ID` (`rzp_test_...`), `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, `BREVO_API_KEY`, `MAIL_FROM`, `GEMINI_API_KEY`, `GEMINI_MODEL`, `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`.
- **Optional Backup Env Vars (names only):** `BACKUP_ENABLED` (`false` by default; set `true` after setting key), `BACKUP_ENCRYPTION_KEY` (64-hex random 32-byte key — store a copy securely outside Render; losing it makes encrypted backups permanently unreadable), `BACKUP_RETENTION_COUNT` (default `7`, range `1..30`).
- `ADMIN_USERNAME`, `ADMIN_PASSWORD`, and `ADMIN_EMAIL` are **not required** once an admin exists in MongoDB. Do **not** set `MONGODB_URI_TEST` on Render.
- **Free-Tier Sleep Catch-Up:** On startup (15s after boot), missed daily jobs (`dailyQuiz` `00:05`, `doubtAutoResolve` `02:45`, `dbBackup` `03:00` when `BACKUP_ENABLED=true`, `feeReminders` `09:00` IST) run **only after their normal IST time** and **strictly once per IST day** (atomically claimed in MongoDB). Orphan file cleanup is strictly excluded from startup catch-up.

### Frontend — Vercel (`client/vercel.json`)
- **Root Directory:** `client` | **Node Version:** `24.x`
- **Install:** `npm ci` | **Build:** `npm run build` | **Output:** `dist`
- **SPA Rewrite:** `/(.*) -> /index.html`
- **Env Vars (names only):** `VITE_API_URL` (`https://<render-service>.onrender.com/api/v1`), `VITE_SOCKET_URL` (`https://<render-service>.onrender.com`).

## Known Limits (v1.0)

1. **PDFKit Indic shaping:** Bundled Noto Gujarati and Devanagari fonts prevent missing glyph boxes, but PDFKit lacks HarfBuzz OpenType shaping, so complex conjuncts/matras may shape imperfectly in receipt and report-card PDFs.
2. **Large bundle chunks:** Vite reports >500 kB chunk warnings for the main app bundle (`index-*.js`) and `LiveClassPage-*.js` (LiveKit SDK); functionality is unaffected.
3. **Unlisted YouTube recordings:** Copying an unlisted YouTube URL or OS-level screen recording cannot be technically prevented.
4. **Cold starts on free hosting:** Axios uses a `60s` timeout with **no auto-retry** on writes or payments.

## Screenshots

<!-- Add final screenshots to docs/screenshots/ and update captions if needed -->
- `docs/screenshots/landing-light.png` — Public landing page (Light)
- `docs/screenshots/admin-dashboard.png` — Admin analytics dashboard (Chart.js)
- `docs/screenshots/teacher-classes.png` — Teacher classes & quick attendance logging
- `docs/screenshots/student-dashboard.png` — Student dashboard & Study Loop ring
- `docs/screenshots/parent-dashboard.png` — Parent child-switcher overview
- `docs/screenshots/mobile-360.png` — Responsive phone view (`360px`)
