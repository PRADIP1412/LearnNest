# Part 3.1 Summary — Fee Plans, Invoices, Late Fines, Offline Payments & Reversals

## 1. Features done (IDs)
- **J1 — Fee Plans, Instalments, Concessions & Invoices**:
  - Multiple fee plans per batch (`feePlans`), case-insensitive unique `{ batchId, name }`.
  - Money stored strictly in integer paise; UI parses rupee strings with max 2 decimals via integer string math (no floating-point rounding drift).
  - Instalments: strictly positive amounts summing exactly to `total`, unique instalment numbers, and non-decreasing chronological due dates (Addition #9).
  - `maxFine` blank or `0` means no cap on late fine.
  - Plan locks automatically once any invoice references it (`409 FEE_PLAN_LOCKED`); archiving remains allowed to preserve history.
  - Idempotent invoice generation (`POST /invoices/generate`, single enrollment or batch bulk). Concession rounding remainder placed on the **last instalment** so totals match exactly; `100%` concession starts as `paid`.
  - Late joiners: any instalment already past due relative to `enrollment.from` becomes due 7 days after joining.
  - Plan change allowed only when ₹0 has been paid (`409 FEE_PLAN_CHANGE_BLOCKED` afterward); cancelled invoices never block regeneration (partial unique index `{ status: { $in: ['pending', 'partial', 'paid'] } }`).
  - Transfer, promotion, and withdrawal share `User.feeLockSeq` with payments (Addition #5), preview affected invoices beforehand via `GET /enrollments/:id/fee-impact` (Addition #6), cancel unpaid `dueDate >= effectiveDate` invoices, close part-paid `dueDate >= effectiveDate` invoices at `paidAmount`, and leave overdue invoices (`dueDate < effectiveDate`) open.
  - Admin **Not Billed** list (`GET /invoices/not-billed`) for active enrollments without a fee plan (Addition #7).
- **J4 — Automatic Late Fine (IST)**:
  - Purely calculated per day after `dueDate` in `Asia/Kolkata`, capped by `maxFine` when set, stops once principal is cleared (`principalClearedDate`).
  - Payments clear **fine first, then principal**.
  - Extra discount & fine waiver (`PATCH /invoices/:id`) require a reason; extra discount cannot reduce net payable below `paidAmount`.
  - Invariant guard (Addition #10): `fineWaived + finePaid` can never exceed `accruedFine` (`409 FINE_INVARIANT_VIOLATION` instead of losing money records).
- **Offline part of J2 & J3 — Offline Payments, Reversals & FY Receipts**:
  - Offline methods: `cash`, `upi`, `bank`. Oldest-first, fine-first allocation across open invoices (including earlier batches). Overpayment and future dates refused.
  - Backdated payment calculates fine as of `paidDate`; refuses backdating earlier than the latest active payment on any touched invoice (`409 PAYMENT_BACKDATED_BEFORE_LATEST`, Addition #2).
  - Preview endpoint (`POST /payments/offline/preview`) returns deterministic `allocationToken`; saving with stale token returns `409 ALLOCATION_CHANGED` with fresh preview instead of silently reallocating (Addition #3).
  - `Idempotency-Key` + `requestHash` + `feeLockSeq` transaction: identical retry returns `200 duplicate: true`; reusing the same key with different details returns `409 IDEMPOTENCY_KEY_REUSED` (Addition #4); concurrent two-admin payments cannot overpay.
  - Atomic permanent receipt numbers per Indian financial year (April–March, e.g. `LN-FY2025-26-0001` vs `LN-FY2026-27-0001`), never reused on rollback.
  - No edit or delete. Reversal once (`reversesPaymentId` unique sparse) with required reason; balances and fine recalculate. Reversing a payment on a `closedAtPaidAmount` invoice reduces the closed amount to what is still paid, or cancels it if zero — never reopens the future fee (Addition #1).
- **J5 — Defaulter List & Notices**:
  - Dynamically calculated defaulters (`GET /invoices/defaulters`) including overdue principal **or** unpaid fine, **including inactive students** clearly marked with an `Inactive` badge (Addition #8).
  - In-app notifications to student and active linked parents when fees are billed, paid, or reversed (Addition #11).
  - Strict access control: teachers get `403` on every fee endpoint and see no fee nav or data anywhere; students and parents see only their own / linked children's invoices (including earlier batches).

## 2. Files added or changed
### Server (`server/`)
- New models: `src/models/FeePlan.js`, `src/models/Invoice.js`, `src/models/Payment.js`
- Updated model: `src/models/User.js` (`feeLockSeq`, `select: false`)
- New service: `src/services/fee.service.js`
- New modules:
  - `src/modules/feePlans/` (`feePlans.validation.js`, `feePlans.service.js`, `feePlans.controller.js`, `feePlans.routes.js`)
  - `src/modules/invoices/` (`invoices.validation.js`, `invoices.service.js`, `invoices.controller.js`, `invoices.routes.js`)
  - `src/modules/payments/` (`payments.validation.js`, `payments.service.js`, `payments.controller.js`, `payments.routes.js`)
- Updated: `src/modules/enrollments/` (`enrollments.validation.js`, `enrollments.service.js`, `enrollments.controller.js`, `enrollments.routes.js`) — `feeLockSeq`, `GET /enrollments/:id/fee-impact`, transactional invoice cancel/close
- Updated: `src/app.js` (mounted `/api/v1/fee-plans`, `/api/v1/invoices`, `/api/v1/payments`, added `Idempotency-Key` to CORS `allowedHeaders`)
- Tests: added `tests/fees.test.js` (`6` tests covering every rule and all 11 additions)

### Client (`client/`)
- New util & hooks: `src/features/fees/utils/moneyInput.js`, `src/features/fees/api/useFees.js`
- New component: `src/features/fees/components/EnrollmentFeeImpactBox.jsx`
- New pages: `src/features/fees/pages/{AdminFeesPage,AdminStudentLedgerPage,StudentFeesPage,ParentFeesPage}.jsx`
- Updated: `src/features/academics/pages/BatchDetailPage.jsx` (fee-impact preview in move/withdraw modals), `src/features/users/pages/UserDetailPage.jsx` (student `Fee Ledger` link), `src/app/layouts/{Admin,Student,Parent}Layout.jsx`, `src/app/router.jsx`
- Browser-review fixes: changed `rowKey` strings to functions in `AdminFeesPage.jsx` (`Not Billed` and `Defaulters` tabs); changed fee stat card grids to `grid-cols-1 sm:grid-cols-2 lg:grid-cols-4` for clean `360px` readability.

### Docs
- Updated: `docs/2 - Database_Design.md`, `docs/3 - API_List.md`, `docs/5 - LearnNest_Roadmap.md`
- Created: `docs/summaries/part-3.1.md`

## 3. Endpoints built (under `/api/v1`)
- **Fee plans:** `GET /fee-plans`, `POST /fee-plans`, `PATCH /fee-plans/:id` *(admin; teacher `403`)*
- **Invoices:** `POST /invoices/generate`, `GET /invoices` *(admin, student/parent own; teacher `403`)*, `GET /invoices/defaulters`, `GET /invoices/not-billed`, `PATCH /invoices/:id` *(admin)*
- **Payments:** `POST /payments/offline/preview`, `POST /payments/offline`, `POST /payments/:id/reverse`, `GET /payments` *(admin, student/parent own; teacher `403`)*
- **Enrollments:** `GET /enrollments/:id/fee-impact` *(admin)*

## 4. Collections and fields used
- **`feePlans`**: `batchId`, `name`, `total`, `instalments [{ no, label, amount, dueDate }]`, `lateFinePerDay`, `maxFine`, `status`; collated unique `{ batchId, name }`.
- **`invoices`**: `studentId`, `enrollmentId`, `planId`, `instalmentNo`, `label`, `amount`, `discount`, `discountReason`, `lateFinePerDay`, `maxFine`, `fine`, `finePaid`, `fineWaived`, `fineWaiveReason`, `paidAmount`, `principalClearedDate`, `dueDate`, `status`, `cancelReason`, `closedAtPaidAmount`; partial unique `{ enrollmentId, planId, instalmentNo }` where `status $in ['pending', 'partial', 'paid']`.
- **`payments`**: `studentId`, `allocations [{ invoiceId, amount, fine }]`, `kind`, `reversesPaymentId`, `amount`, `method`, `status`, `receiptNo`, `idempotencyKey`, `requestHash` (`select: false`), `paidAt`, `paidDate`, `recordedBy`, `note`; sparse unique `orderId`, `paymentId`, `receiptNo`, `reversesPaymentId`, `idempotencyKey`.
- **`users`**: added `feeLockSeq` (`select: false`).
- **`counters`**: permanent `receipt:FYxxxx-xx` sequences.
- **`notifications`**, **`activityLogs`**: in-app fee notices and audit diffs.

## 5. Tests run, with real results
- **Step 0 full server suite (`npm --prefix server test`, `task-1475`)**: all **10/10 existing suites (62/62 tests)** passed in one single run (`academics` 5, `auth` 9, `env` 3, `health` 5, `helpers` 9, `leaves` 4, `schedule` 8, `syllabus` 5, `testDb` 6, `users` 8). On that run, the new `fees.test.js` caught MongoDB rejecting `$ne` in `Invoice` partial index — fixed to `$in: ['pending', 'partial', 'paid']`.
- **`tests/fees.test.js` (`task-1490`)**: **PASS** — **`6/6` tests passed** (`40.16s`) covering pure rounding & FY codes, plan validation/lock & Addition #9, idempotent generation/late joiner/100% concession/plan change/cancelled regen/not-billed (#7)/notice (#11), IST fine/cap/stop-on-clear/discount/waive invariant (#10), oldest-first fine-first payments/backdate (#2)/stale preview 409 (#3)/idempotency 409 (#4)/two-admin race/FY receipts/notices (#11), and reversals/`closedAtPaidAmount` (#1)/move fee-impact (#5/#6)/defaulters incl. inactive (#8)/teacher 403/student & parent earlier-batch privacy. *(Total across suite: **11/11 files, 68/68 tests passing**.)*
- **Client production build (`npm --prefix client run build`)**: **PASS** — `1895` modules transformed, `0` raw hex colors outside `styles/index.css`.
- **Browser check (all 4 roles on `learnnest_test`, Light, Dark & `360px`, cleaned up afterward)**:
  - **Admin (`b31_admin`):** Plans tab (`Locked (2)` badges), Aarav Mehta's ledger (earlier-batch `Sem 7` overdue ₹1,000 + ₹50 fine, generated `Sem 8` 2 invoices, ₹1,100 cash preview & save allocating fine-first oldest-first → `LN-FY2026-27-0001`, total due ₹2,050), Payments tab (`Reverse` button), Light & Dark themes. Initial pass caught `rowKey` string bug on Not Billed & Defaulters tabs — fixed and **re-checked**: Not Billed (`Neha Rao` + `Assign Plan & Bill`), Defaulters (`Defaulters: 2`, `₹1,500` principal, `₹100` fine, `₹1,600` total, `Former Student` with **`Inactive`** badge), and `360px` stacked stat cards all **PASS**.
  - **Teacher (`b31_teacher`):** no `Fees` nav item; direct `/admin/fees` and `/student/fees` redirected to `/teacher`. **PASS**.
  - **Student (`b31_student`) & Parent (`b31_parent`):** summary cards (`₹3,000` billed, `₹1,000` paid, `₹50` fine due, `₹2,050` total due), earlier-batch `Sem 7` (`Paid`) & `Sem 8` (`Overdue`/`Pending`), receipt `LN-FY2026-27-0001`, Light & Dark, `360px` zero horizontal overflow. **PASS**.
  - **Console/network:** zero unexpected `4xx/5xx` requests; zero runtime errors after the `rowKey` fix.

## 6. Not done, known issues, assumptions
- Deferred to **Section 3, Prompt 3.2**: Razorpay online payment order/verify/webhook, PDF receipts (`pdfkit`), automated fee reminders, and collection reports/CSV exports.
- Note: `Invoice.js` uses `{ status: { $in: ['pending', 'partial', 'paid'] } }` in its partial unique index because MongoDB does not support `$ne` inside `partialFilterExpression`.
- `RAZORPAY_WEBHOOK_SECRET` in `server/.env` is still `<SET_LATER>` (needed before Prompt 3.2).

## 7. Manual steps for you
1. Before **Prompt 3.2**, fill `RAZORPAY_WEBHOOK_SECRET` in `server/.env`.
2. Ready for **Section 3, Prompt 3.2** (Razorpay test payments, PDF receipts, reminders, and collection reports) whenever you say.
