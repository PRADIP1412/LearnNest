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
- `docs/5 - LearnNest_Roadmap.md` (marked Section 1 status in progress for 1.1)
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
- **Server Vitest + Supertest (`npm test`)**: **PASS** — `4` test files, `22` tests passed (`2.85s`)
  - `tests/testDb.test.js`: 6 passed (safety guard unit tests + runtime `MONGODB_URI === MONGODB_URI_TEST` check)
  - `tests/env.test.js`: 2 passed
  - `tests/helpers.test.js`: 9 passed
  - `tests/health.test.js`: 5 passed
- **Test DB safety abort check**: **PASS** — overriding `MONGODB_URI_TEST` to match `MONGODB_URI` caused Vitest to abort before running any tests (`Refusing to run tests: MONGODB_URI_TEST points to the same database ("learnnest") as MONGODB_URI.`).
- **Client production build (`npm run build`)**: **PASS** — `vite build` succeeded in `9.08s` (`1740` modules transformed, lazy chunks generated for `HomePage`, `UiPreviewPage`, `NotFoundPage`).
- **Live health check (`GET http://localhost:5000/api/v1/health`)**: **PASS** — returned `success: true`, `status: "ok"`, `database: "connected"`, `todayIst: "2026-12-25"`, `meta: null`.
- **Raw hex color scan on `client/src/` (excluding `src/styles/index.css`)**: **PASS** — `0` matches.
- **Git secret tracking check (`git check-ignore` / `git ls-files`)**: **PASS** — both `server/.env` and `client/.env` are ignored (`**/.env`); `0` `.env` files tracked.
- **External services (`npm run check:services`, latest run)**: **4/6 PASS, 2/6 FAIL**
  - `PASS` MongoDB (connect + transaction) — `1452ms`
  - `PASS` Cloudinary (ping) — `1059ms`
  - `PASS` Razorpay (test order, 100 paise) — `704ms`
  - `FAIL` Brevo (account check) — `HTTP 401`: IP `2409:40c1:6439:37d0:4e8:db4f:780d:64f6` not in Brevo Authorised IPs
  - `FAIL` Gemini (tiny request, `GEMINI_MODEL=gemini-3.8-flash`) — `504 DEADLINE_EXCEEDED` at `12738ms` (earlier probe also returned `503 UNAVAILABLE` high demand). Same key **PASS**ed on `gemini-3.5-flash-lite` (`4821ms`, `"OK"`). `gemini-2.5-flash` returned `404` (no longer available to new users).
  - `PASS` LiveKit (list rooms) — `781ms` (`0` active rooms)
- **Visual browser check (`/ui-preview`, Light/Dark themes, 360px mobile)**: **INCOMPLETE / STOPPED BY USER TAKEOVER** — browser subagent was stopped when the user took over the `http://localhost:5173` tab; not reported as passed.

## 6. Not done, known issues, assumptions
- **Visual UI verification** of `/ui-preview` (Light, Dark, 360px) was paused after user took over the browser tab. Dev servers are running at `http://localhost:5173` and `http://localhost:5000`.
- **Brevo `check:services` fails** until the current IP is added in Brevo Authorised IPs.
- **Gemini `check:services` fails** with `GEMINI_MODEL=gemini-3.8-flash` due to upstream `503`/`504`. `server/.env.example` and `checkServices.js` default fallback use `gemini-3.5-flash-lite`; `server/.env` was left unchanged for your review.
- **`server/` npm audit findings (`6` total: `1` moderate, `1` high, `4` critical; `0` non-breaking fixes available via `npm audit fix --dry-run`)**:
  - `mongodb` (`6.20.0`, critical, transitive via `mongoose@8.24.15`, **runtime**): SRV redirect (`GHSA-qmhq-mh7j-xr7c`), timeout reply exposure (`GHSA-77w5-j825-v4qm`), OIDC environment confusion (`GHSA-c5cf-gf4q-92vj`). Requires **major** `mongoose@9.13.6`.
  - `mongoose` (`8.24.15`, critical, direct, **runtime**): via `mongodb` above. Requires **major** `mongoose@9.13.6`.
  - `zod` (`3.25.76`, high, direct, **runtime**): oversized constrained collection memory exhaustion (`GHSA-mrhx-c7xc-m3w5`). Requires **major** `zod@4.6.7`.
  - `@vitest/mocker` (`3.2.7`, moderate, transitive via `vitest@3.2.7`, **dev/test only**): path traversal & mock registration code injection (`GHSA-82fw-gwwq-j7x9`, `GHSA-qxg6-89mg-rqv8`). Requires **major** `vitest@5.1.2`.
  - `tinypool` (`1.1.1`, critical, transitive via `vitest@3.2.7`, **dev/test only**): prototype pollution gadget in worker/run options (`GHSA-5gmw-xhrv-c9v3`, `GHSA-85c8-ppgw-ccpr`). Requires **major** `vitest@5.1.2`.
  - `vitest` (`3.2.7`, critical, direct devDependency, **dev/test only**): via `@vitest/mocker`, `tinypool`, and `GHSA-82fw-gwwq-j7x9`. Requires **major** `vitest@5.1.2`.
  - No major upgrades were applied automatically; awaiting user approval.
- `RAZORPAY_WEBHOOK_SECRET` is still `<SET_LATER>` (does not block startup).
- Minor doc wording difference noted: Final Functionality List PDF says `bcrypt`, Project Rules §2 specifies `bcryptjs` (will use `bcryptjs` in Section 1.2).
- `/ui-preview` is a temporary route to be removed once feature UI pages are built.

## 7. Manual steps for you
1. **Brevo:** Authorize your current IP at `https://app.brevo.com/security/authorised_ips`, then re-run `npm run check:services`.
2. **Gemini:** Confirm whether to switch `GEMINI_MODEL=gemini-3.5-flash-lite` in `server/.env` (tested working with your key) or wait for `gemini-3.8-flash` capacity.
3. **Major upgrades (npm audit):** Confirm whether to upgrade `mongoose` (`8→9`), `zod` (`3→4`), and `vitest` (`3→5`), or keep current majors.
4. **UI preview check:** Inspect `http://localhost:5173/ui-preview` in your open browser tab across Light, Dark, and `360px` width (or tell me to resume browser verification), and report any fixes needed.
5. **Security note:** Consider rotating the keys that were pasted in chat earlier.
6. **Razorpay webhook:** Set `RAZORPAY_WEBHOOK_SECRET` in `server/.env` before Section 3.2.
