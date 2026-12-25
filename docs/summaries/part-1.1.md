# Part 1.1 Summary — Project Foundation

## 1. Features done (IDs)
- Foundation complete (no login or business features yet).
- Groundwork for **K6** (Light, Dark, System theme without pre-paint flash; responsive shell from 360px wide) and **K8** (reusable loading, empty, and error state components).

## 2. Files added or changed
### Root
- `.gitignore` (added `.vitest/` for Vitest 5 output), `README.md`, `package.json`, `package-lock.json`
- Folder layout matching Project Rules §3 (`docs/summaries/`, `client/src/{app,components/ui,features/preview,lib,styles}`, `server/src/{config,models,middlewares,utils,jobs,sockets,modules}`, `server/scripts`, `server/tests`)

### Server (`server/`)
- `package.json`, `package-lock.json`, `vitest.config.js`, `.env.example` (`.env` created locally and gitignored)
- Upgraded majors (approved by user, Node `v26.15.0` verified compatible with all engine ranges):
  - `mongoose`: `8.24.15` → `9.13.6` (pulls `mongodb@7.9.1`; Node `>=20.19.0`)
  - `zod`: `3.25.76` → `4.6.7` (updated `env.js` to `z.url({ error })` and unified `{ error }` messages; hardened `formatZodFields` in `errorHandler.js` around `.issues`)
  - `vitest`: `3.2.7` → `5.1.2` (Node `^22.12.0 || ^24.0.0 || >=26.0.0`; `.vitest/` gitignored)
- `src/config/env.js`, `src/config/db.js`, `src/config/testDb.js`
- `src/utils/response.js`, `src/utils/asyncHandler.js`, `src/utils/pagination.js`, `src/utils/date.js`, `src/utils/money.js`
- `src/middlewares/errorHandler.js`, `src/middlewares/validate.js`, `src/middlewares/rateLimiter.js`
- `src/sockets/index.js`
- `src/app.js`, `src/server.js`
- `scripts/checkServices.js`
- `tests/setup.js`, `tests/testDb.test.js`, `tests/env.test.js`, `tests/helpers.test.js`, `tests/health.test.js`

### Client (`client/`)
- `package.json`, `package-lock.json`, `vite.config.js`, `index.html`, `.env.example` (`.env` created locally and gitignored)
- `src/styles/index.css` (Tailwind v4 + Calm Study Desk CSS tokens)
- `src/lib/cn.js`, `src/lib/theme.js`, `src/lib/formatters.js`, `src/lib/axios.js`, `src/lib/socket.js`
- `src/app/providers.jsx`, `src/app/ErrorBoundary.jsx`, `src/app/ThemeSwitch.jsx`, `src/app/AppShell.jsx`, `src/app/HomePage.jsx`, `src/app/NotFoundPage.jsx`, `src/app/router.jsx`, `src/app/App.jsx`
- `src/components/ui/`: `Button`, `Input`, `Select`, `Textarea`, `DatePicker`, `FileUpload`, `Modal`, `Drawer`, `Table`, `Pagination`, `Card`, `StatCard`, `Badge`, `Tabs`, `Toast`, `Skeleton`, `EmptyState`, `ErrorState`, `Avatar`, `PageHeader`, `index.js`
- `src/features/preview/UiPreviewPage.jsx` (temporary `/ui-preview` showcase)
- `src/main.jsx`

### Docs
- `docs/5 - LearnNest_Roadmap.md` (marked Prompt 1.1 done; Section 1 in progress awaiting 1.2 and 1.3)
- `docs/summaries/part-1.1.md`

### Extra packages approved beyond Rules §2
- Root: `concurrently` (run client + server together with `npm run dev`)
- Server: `dotenv` (load `.env` reliably in server, scripts, and tests)

### Pending npm install scripts reviewed
- **Approved:** `esbuild` (`server`: `0.28.2`, `client`: `0.25.12`) — validates/links platform native binary for Vite/Vitest.
- **Denied:** `@google/genai` (`preinstall` is `echo 'preinstall: no-op'`) and `protobufjs` (`postinstall` only prints a version-scheme warning).

## 3. Endpoints built
- `GET /api/v1/health` — Public health endpoint returning `{ success: true, data: { status, service, uptimeSec, timestampUtc, todayIst, database }, meta: null }`.
- Socket.IO initialized on the HTTP server (CORS restricted to `CLIENT_URL`); no auth or business events yet (planned for Section 4).

## 4. Collections and fields used
- None created or queried by application code yet (Database Design v2.2 collections start in Section 1.2).
- `server/scripts/checkServices.js` temporarily creates, uses inside a transaction, and drops `__learnnest_tx_check`.

## 5. Tests run, with real results
- **Security audit (`npm audit`)**: **PASS**
  - Root: `found 0 vulnerabilities`
  - Server: `found 0 vulnerabilities` (down from 6: 1 moderate, 1 high, 4 critical)
  - Client: `found 0 vulnerabilities`
- **Server Vitest 5.1.2 + Supertest (`npm test`)**: **PASS** — `4` test files, `22` tests passed (`4.79s`)
  - `tests/testDb.test.js`: 6 passed (safety guard unit tests + runtime `MONGODB_URI === MONGODB_URI_TEST`)
  - `tests/env.test.js`: 2 passed (Zod 4 env loader)
  - `tests/helpers.test.js`: 9 passed (pagination, IST/UTC date, paise money)
  - `tests/health.test.js`: 5 passed (health envelope, CORS, 404, invalid JSON, Zod 4 validate middleware)
- **Test DB safety abort check**: **PASS** — overriding `MONGODB_URI_TEST` to match `MONGODB_URI` aborted Vitest before any tests ran.
- **Client production build (`npm run build`)**: **PASS** — `vite build` succeeded in `8.68s` (`1740` modules transformed, lazy route chunks generated).
- **Live health check (`GET http://localhost:5000/api/v1/health` on Mongoose 9 + Zod 4)**: **PASS** — `success: true`, `status: "ok"`, `database: "connected"`, `todayIst: "2026-12-25"`, `meta: null`.
- **Raw hex color scan on `client/src/` (excluding `src/styles/index.css`)**: **PASS** — `0` matches.
- **Git secret tracking check**: **PASS** — `server/.env` and `client/.env` are gitignored (`**/.env`); `0` `.env` files tracked.
- **UI preview (`/ui-preview`, Light, Dark, 360px)**: **Checked and approved by user.**
- **External services (`npm run check:services`, post-upgrade run)**: **4/6 PASS, 2/6 FAIL**
  - `PASS` MongoDB (connect + transaction, Mongoose 9 / driver 7.9.1) — `1269ms`
  - `PASS` Cloudinary (ping) — `1007ms`
  - `PASS` Razorpay (test order, 100 paise) — `370ms`
  - `FAIL` Brevo (account check) — `HTTP 401`: Brevo still sees unrecognised IPv6 `2409:40c1:6439:37d0:4e8:db4f:780d:64f6`
  - `FAIL` Gemini (tiny request) — `server/.env` still reads `GEMINI_MODEL=gemini-3.8-flash`, which returned `503 UNAVAILABLE` (high demand). Earlier probe on the same key passed with `gemini-3.5-flash-lite` (`4821ms`, `"OK"`).
  - `PASS` LiveKit (list rooms) — `324ms` (`0` active rooms)

## 6. Not done, known issues, assumptions
- **Brevo `check:services`:** still blocked by Brevo Authorised IPs for IPv6 address `2409:40c1:6439:37d0:4e8:db4f:780d:64f6` (if only IPv4 was added, add this IPv6 too or disable IP blocking in Brevo).
- **Gemini `check:services`:** `server/.env` on disk still contains `GEMINI_MODEL=gemini-3.8-flash` (ensure the file is saved with `gemini-3.5-flash-lite` if updated).
- **Mongoose 9 migration note for Sections 1.2+:** `pre` middleware no longer accepts `next()` (use `async/await`), and `doValidate()` returns a Promise.
- `RAZORPAY_WEBHOOK_SECRET` is still `<SET_LATER>` (does not block startup).
- Minor doc wording difference noted: Final Functionality List PDF says `bcrypt`, Project Rules §2 specifies `bcryptjs` (will use `bcryptjs` in Section 1.2).
- `/ui-preview` is a temporary route to be removed once feature UI pages are built.

## 7. Manual steps for you
1. **Brevo:** Check that IPv6 `2409:40c1:6439:37d0:4e8:db4f:780d:64f6` is authorized (or IP restriction disabled) in Brevo → Security → Authorised IPs, then re-run `npm run check:services`.
2. **Gemini:** Confirm `server/.env` is saved with `GEMINI_MODEL=gemini-3.5-flash-lite` (currently still `gemini-3.8-flash` on disk), then re-run `npm run check:services`.
3. **Razorpay webhook:** Set `RAZORPAY_WEBHOOK_SECRET` in `server/.env` before Section 3.2.
4. **Security note:** Consider rotating keys that were pasted in chat earlier.
