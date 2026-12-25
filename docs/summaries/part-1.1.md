# Part 1.1 Summary — Project Foundation

## 1. Features done (IDs)
- Foundation only (no login or business features yet).
- Groundwork for **K6** (Light, Dark, System theme without pre-paint flash; responsive shell from 360px wide) and **K8** (reusable loading, empty, and error state components).

## 2. Files added or changed
### Root
- `.gitignore`, `README.md`, `package.json`, `package-lock.json`
- Folder layout matching Project Rules §3 (`docs/summaries/`, `client/src/{app,components/ui,features/preview,lib,styles}`, `server/src/{config,models,middlewares,utils,jobs,sockets,modules}`, `server/scripts`, `server/tests`)

### Server (`server/`)
- `package.json`, `package-lock.json`, `vitest.config.js`, `.env.example` (`.env` created locally and gitignored)
- `src/config/env.js`, `src/config/db.js`
- `src/utils/response.js`, `src/utils/asyncHandler.js`, `src/utils/pagination.js`, `src/utils/date.js`, `src/utils/money.js`
- `src/middlewares/errorHandler.js`, `src/middlewares/validate.js`, `src/middlewares/rateLimiter.js`
- `src/sockets/index.js`
- `src/app.js`, `src/server.js`
- `scripts/checkServices.js`
- `tests/env.test.js`, `tests/helpers.test.js`, `tests/health.test.js`

### Client (`client/`)
- `package.json`, `package-lock.json`, `vite.config.js`, `index.html`, `.env.example` (`.env` created locally and gitignored)
- `src/styles/index.css` (Tailwind v4 + Calm Study Desk CSS tokens)
- `src/lib/cn.js`, `src/lib/theme.js`, `src/lib/formatters.js`, `src/lib/axios.js`, `src/lib/socket.js`
- `src/app/providers.jsx`, `src/app/ErrorBoundary.jsx`, `src/app/ThemeSwitch.jsx`, `src/app/AppShell.jsx`, `src/app/HomePage.jsx`, `src/app/NotFoundPage.jsx`, `src/app/router.jsx`, `src/app/App.jsx`
- `src/components/ui/`: `Button`, `Input`, `Select`, `Textarea`, `DatePicker`, `FileUpload`, `Modal`, `Drawer`, `Table`, `Pagination`, `Card`, `StatCard`, `Badge`, `Tabs`, `Toast`, `Skeleton`, `EmptyState`, `ErrorState`, `Avatar`, `PageHeader`, `index.js`
- `src/features/preview/UiPreviewPage.jsx` (temporary `/ui-preview` showcase)
- `src/main.jsx`

### Docs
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
- **Server Vitest + Supertest (`npm test`)**: **PASS** — `3` test files, `16` tests passed (`4.85s`)
  - `tests/env.test.js`: 2 passed
  - `tests/helpers.test.js`: 9 passed
  - `tests/health.test.js`: 5 passed
- **Client production build (`npm run build`)**: **PASS** — `vite build` succeeded in `9.08s` (`1740` modules transformed, lazy chunks generated for `HomePage`, `UiPreviewPage`, `NotFoundPage`).
- **Live health check (`GET http://localhost:5000/api/v1/health`)**: **PASS** — returned `success: true`, `status: "ok"`, `database: "connected"`, `todayIst: "2026-12-25"`, `meta: null`.
- **Raw hex color scan on `client/src/` (excluding `src/styles/index.css`)**: **PASS** — `0` matches.
- **Git secret tracking check (`git check-ignore` / `git ls-files`)**: **PASS** — both `server/.env` and `client/.env` are matched by `.gitignore` (`**/.env`); `0` `.env` files tracked.
- **External services (`npm run check:services`, run 2)**: **4/6 PASS, 2/6 FAIL**
  - `PASS` MongoDB (connect + transaction) — `1391ms` (note: run 1 hit a transient TLS alert 80 error; run 2 passed cleanly)
  - `PASS` Cloudinary (ping) — `1005ms`
  - `PASS` Razorpay (test order, 100 paise) — `370ms`
  - `FAIL` Brevo (account check) — `HTTP 401`: current IP address (`2409:40c1:6439:37d0:4e8:db4f:780d:64f6`) is not authorized in Brevo Security → Authorised IPs
  - `FAIL` Gemini (tiny request, `GEMINI_MODEL=gemini-3.8-flash`) — `504 DEADLINE_EXCEEDED` at `10807ms` (follow-up probe got `503 UNAVAILABLE` high demand). Same API key **PASS**ed on `gemini-3.5-flash-lite` in `4821ms` (`"OK"`). `gemini-2.5-flash` returned `404` (no longer available to new users).
  - `PASS` LiveKit (list rooms) — `1165ms` (`0` active rooms)
- **Visual browser check (`/ui-preview`, Light/Dark themes, 360px mobile)**: **NOT COMPLETED** — browser verification subagent was canceled by user before finishing; not reported as passed.

## 6. Not done, known issues, assumptions
- Visual inspection of `/ui-preview` in Light theme, Dark theme, and at `360px` width was **not completed** (browser subagent canceled). Please open `http://localhost:5173/ui-preview` manually to verify.
- **Brevo `check:services` fails** until the current IP is added in Brevo Authorised IPs.
- **Gemini `check:services` fails** with `GEMINI_MODEL=gemini-3.8-flash` due to upstream `503`/`504` high demand. `server/.env.example` and the `checkServices.js` default fallback were updated to `gemini-3.5-flash-lite`, while `server/.env` was left unchanged for your review.
- `npm audit` reported `6` vulnerabilities in `server/` transitive dependencies (`1 moderate, 1 high, 4 critical`) and `0` in root/client. Left untouched to avoid breaking updates without review.
- `RAZORPAY_WEBHOOK_SECRET` is still `<SET_LATER>` (does not block startup).
- Minor doc wording difference noted: Final Functionality List PDF says `bcrypt`, Project Rules §2 specifies `bcryptjs` (will use `bcryptjs` in Section 1.2).
- `/ui-preview` is a temporary route to be removed once feature UI pages are built.

## 7. Manual steps for you
1. **Brevo:** Authorize your current IP address at Brevo → Security → Authorised IPs (`https://app.brevo.com/security/authorised_ips`), then re-run `npm run check:services`.
2. **Gemini:** Optionally change `GEMINI_MODEL=gemini-3.5-flash-lite` in `server/.env` (tested working with your key) instead of `gemini-3.8-flash`, or retry later when `gemini-3.8-flash` demand subsides.
3. **UI check:** Run `npm run dev` and inspect `http://localhost:5173/ui-preview` in Light theme, Dark theme, and `360px` width (including table-to-cards switch, mobile drawer, modal, and toasts).
4. **Security note:** Since service credentials were pasted in chat earlier, consider rotating those keys when convenient.
5. **Razorpay webhook:** Set `RAZORPAY_WEBHOOK_SECRET` in `server/.env` before Section 3.2.
