# Part 3.2 Summary — Razorpay Online Payments, PDF Receipts, Reminders & Reports

## 1. Features done (IDs)
- **Online J2 — Razorpay Test-Mode Payments, Webhooks & Unallocated Excess**:
  - Strict test-mode guard: refuses any Razorpay action unless `RAZORPAY_KEY_ID` starts with `rzp_test_` (`403 RAZORPAY_TEST_MODE_ONLY`).
  - `POST /payments/order` (`student`, `parent` only): server computes due amounts from chosen open invoices; partial allowed, minimum ₹1 (`100` paise), never above due. Pending orders (`status: 'created'`) never alter balances; double-clicks reuse open orders matching `{ studentId, amount, targetInvoiceIds }` (within 24h) under `feeLockSeq`.
  - Single idempotent capture settler (`settleCapturedRazorpayPayment`) shared by checkout **verify**, **webhook**, and **check-status**: verifies `order_id`, exact `amount`, `currency === 'INR'`, and `captured` status. Racing callers produce **exactly one** payment, **one** FY receipt number, **one** invoice credit, and **one** in-app notice to student & parent (Addition #7).
  - Offline backdating rule never rejects captured online payments (Addition #1); allocates at capture timestamp; any excess (already paid, cancelled, or transferred invoice) is stored as `unallocatedAmount` (`unallocatedStatus: 'pending_review'`) and never lost.
  - Webhook (`POST /payments/webhook`): raw-body HMAC (`express.raw` mounted **before** `express.json()` and **before** the `/api` rate limiter, exempt from normal rate limiting — Addition #6). Duplicate & unknown events return `200`; temporary failures throw to `5xx` for Razorpay retry; out-of-order `payment.failed` never overwrites `success`; failed attempt followed by captured retry succeeds.
  - `POST /payments/orders/:id/check-status` handles closed browsers and localhost (auto-checked once on fee page load + manual button for student, parent, and admin).
  - Admin resolution (`POST /payments/:id/resolve-unallocated`, Addition #2): conditionally **applies** unallocated excess to an open invoice of the same student (no new payment, no second receipt) **OR** marks **refunded** with a reference — never both, never twice.
  - Online reversal protection (Addition #3): blocks reversal while excess is `pending_review`, `applied`, or `refunded` with clear explanations; reversing a clean online payment returns an explicit bookkeeping-only `refundNotice` (no refund via Razorpay).
- **J6 — PDF Receipts & Automated Reminders**:
  - `GET /payments/:id/receipt`: streams PDF (`pdfkit` + bundled Google Noto Sans TTF fonts in `server/assets/fonts/`) for successful payments only (admin or own student/parent; teacher `403`, pending/failed `400`). Shows `₹` symbol, separate unallocated excess line so totals match Razorpay (Addition #4), and a centered **`REVERSED`** banner with date & reason when reversed.
  - Fee reminders (`POST /fees/reminders` + daily `node-cron` job at `09:00 Asia/Kolkata`, skipped in `NODE_ENV=test`): covers anything due within the **next 3 days** (`today <= dueDate <= today + 3`, Addition #5) plus overdue invoices; 7-day deduplication per `(invoiceId, stage, userId)`; respects `notificationPrefs`; daily email cap in `counters`; per-item fault isolation; full sent/skipped/failed report.
- **J7 — Fee Reports & Safe CSV Export**:
  - `GET /reports/fees` (admin only; teacher `403`): `daily`, `monthly`, `fy` (April–March), `by_method`, and `outstanding_by_batch`. Strictly IST `paidDate` boundaries; reversals recorded **on their own date**; shows allocated, unallocated, gross, reversed, and net so collections match Razorpay (Addition #4).
  - CSV export (`format=csv`) protects cells starting with `=`, `+`, `-`, `@`, `\t`, or `\r` with a leading `'`.

## 2. Files added or changed
### Server (`server/`)
- Packages installed (approved in Project Rules §2): `pdfkit`, `node-cron` (`found 0 vulnerabilities`).
- Fonts added: `assets/fonts/{NotoSans-Regular,NotoSans-Bold,NotoSansDevanagari-Regular,NotoSansGujarati-Regular}.ttf`.
- Updated model: `src/models/Payment.js` (`targetInvoiceIds`, `targetKey`, `failureReason`, `unallocatedAmount`, `unallocatedStatus`, `unallocatedResolutionNote`, `unallocatedRefundRef`, `unallocatedAppliedInvoiceId`, `unallocatedAppliedAmount`, `unallocatedResolvedBy`, `unallocatedResolvedAt`).
- New services & job: `src/services/{razorpay,receiptPdf,feeReminder,feeReports}.service.js`, `src/jobs/feeReminder.job.js`.
- New routes: `src/modules/fees/fees.routes.js` (`POST /fees/reminders`), `src/modules/reports/reports.routes.js` (`GET /reports/fees`).
- Updated: `src/modules/payments/{paymentsOnline.service,payments.service,payments.validation,payments.controller,payments.routes}.js`, `src/app.js` (raw-body webhook before JSON & rate limiter), `src/server.js` (daily cron start/stop).
- Tests: added `tests/feesOnline.test.js` (`4` tests covering all rules & all 8 additions).

### Client (`client/`)
- New util & components: `src/features/fees/utils/loadRazorpay.js`, `src/features/fees/components/{OnlinePayPanel,AdminUnallocatedPanel,AdminFeeReportsPanel}.jsx`.
- Updated: `src/features/fees/api/useFees.js` (fixed token read to reuse `getStoredToken()` from `authStorage.js`), `src/features/fees/pages/{StudentFeesPage,ParentFeesPage,AdminFeesPage,AdminStudentLedgerPage}.jsx`.

### Docs
- Updated: `docs/2 - Database_Design.md`, `docs/3 - API_List.md`, `docs/5 - LearnNest_Roadmap.md` (Section 3 marked **Done**).
- Created: `docs/summaries/part-3.2.md`.

## 3. Endpoints built (under `/api/v1`)
- `POST /payments/order` *(student, parent)*
- `POST /payments/verify` *(student, parent)*
- `POST /payments/webhook` *(Razorpay raw body, exempt from normal rate limit)*
- `POST /payments/orders/:id/check-status` *(admin, student own, parent own)*
- `POST /payments/:id/resolve-unallocated` *(admin)*
- `GET /payments/:id/receipt` *(admin, student own, parent own; teacher `403`)*
- `POST /fees/reminders` *(admin)*
- `GET /reports/fees` *(admin; teacher `403`; JSON or formula-safe CSV)*

## 4. Collections and fields used
- **`payments`**: extended with `targetInvoiceIds`, `targetKey`, `failureReason`, and `unallocated*` resolution fields + sparse indexes.
- **`counters`**: added `fee_reminder_emails:<IST_DATE>` daily cap with TTL.
- **`notifications`**: `fee_reminder:<stage>:<invoiceId>` (7-day dedupe), `fee_paid`, `fee_unallocated`.
- **`activityLogs`**: `payment.online_capture`, `payment.unallocated_apply`, `payment.unallocated_refund`.

## 5. Tests run, with real results
- **Env verification (no values printed):** `RAZORPAY_WEBHOOK_SECRET_loaded: true`, `RAZORPAY_KEY_ID_is_test: true`, `RAZORPAY_KEY_SECRET_loaded: true`.
- **Step 0 full server suite (`npm --prefix server test`, `task-1553`)**: **PASS** — **`11/11` files, `68/68` tests passed** in one single run (`205.39s`).
- **`tests/feesOnline.test.js` (`task-1624`)**: **PASS** — **`4/4` tests passed** (`18.22s`, bringing total suite to **`12/12` files, `72/72` tests passing**):
  - non-`rzp_test_` refusal & CSV formula-injection escaping
  - order rules, reuse, pending invariance, signature check, concurrent `verify` + `webhook` + `check-status` race (1 payment, 1 receipt, 1 notice each #7), out-of-order fail after capture, unknown webhook `200`, online reversal `refundNotice`
  - unallocated excess on cancelled invoice, online capture exempt from offline backdate guard (#1), reports matching Razorpay (#4), apply excess without second receipt + duplicate resolve blocked (#2), reversal blocked while pending/applied (#3)
  - reminders covering next 3 days (#5) + overdue + 7d dedupe + prefs + daily email cap, PDF receipt `%PDF`, teacher `403`, CSV export, webhook rate-limit exempt (#6)
- **Real Razorpay test-mode order check:** **PASS** — created `order_UGYF1fAyloODGU` (`100` paise, `INR`, `created`).
- **Receipt PDF visual inspection (`sample-receipt.pdf`, `29162` bytes):**
  - Initial inspection caught **`REVERSED` banner text overlapping subtitle** (`doc.y - 25`); fixed with saved `bannerY` and re-inspected visually: **PASS** — red text centered cleanly inside banner, `₹90.50` / `₹10.00` / `₹100.50` / `₹50.00` / `₹150.50` crisp, unallocated excess shown separately.
  - **Hindi/Gujarati note (Addition #8):** the simple test names `प्रदीप मकवाना` and `પ્રદીપ મકવાણા` rendered legibly in the inspected PDF using `NotoSansDevanagari` / `NotoSansGujarati`; however, **`pdfkit` does not include a HarfBuzz Indic shaping engine**, so complex Indic conjuncts or reordered vowel matras (e.g. `િ`) are **not guaranteed** to shape properly.
- **Client production build (`npm --prefix client run build`)**: **PASS** — `1899` modules transformed (`11.86s`), `0` raw hex colors outside `styles/index.css`.
- **Browser check (all 4 roles on `learnnest_test`, Light/Dark, `360px`, cleaned up afterward)**:
  - **Admin (`b32_admin`):** Send Reminders (`Upcoming (next 3d): 1`, `In-app sent: 2`), Payments (`PDF`, `Reverse` modal showing amber bookkeeping-only no-refund banner), Reports (`Gross ₹725.00`, `Unallocated ₹200.00`, `Allocated ₹525.00`, `By payment method`, `Outstanding by batch`, `Export CSV`), Unallocated (`Apply to Invoice` → `#2 Term 2` → badge `Applied`, still 1 receipt), Light/Dark & `360px` (`345px`, no overflow). **PASS**.
  - **Teacher (`b32_teacher`):** no `Fees` nav item; `/admin/fees` redirected to `/teacher`. **PASS**.
  - **Student (`b32_student`) & Parent (`b32_parent`):** `Pay Online (Test Mode)` showing `#2 Term 2` (`₹300.00` left after ₹200 excess applied), `LN-FY2026-27-0001` with working `PDF` download (`200 OK application/pdf`), Light/Dark & `360px` zero horizontal overflow. **PASS**.
  - **Console/network:** zero unexpected `4xx/5xx` requests and zero console errors.

## 6. Not done, known issues, assumptions
- **Indic PDF shaping limitation (Addition #8):** while `प्रदीप मकवाना` and `પ્રદીપ મકવાણા` rendered cleanly in the test PDF, `pdfkit` lacks HarfBuzz OpenType shaping, so arbitrary complex Hindi/Gujarati conjuncts/matras are not marked universally passed (full shaping would require a native shaper or headless HTML-to-PDF).
- Live Razorpay webhook HTTP delivery from Razorpay's servers cannot reach `localhost`; once deployed to Render (Section 8), update the webhook URL in Razorpay Dashboard to `https://<render-domain>/api/v1/payments/webhook`.
- **Section 3 (Fees and payments) is complete.** Section 4 (Classes and attendance) is not started.

## 7. Manual steps for you
1. None required for 3.2 locally — tests, real test-mode order, PDF visual check, client build, and 4-role browser check all passed and `learnnest_test` is cleaned up.
2. In Section 8 (deployment), update your Razorpay webhook URL to your live Render domain `/api/v1/payments/webhook` (keep the same secret).
3. Ready for **Section 4, Prompt 4.1** whenever you say.
