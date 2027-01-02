# Part 9.7 Summary — FE10: Razorpay Refunds & Automatic Database Backup

Branch: `enhancements` (branched from `v1.0`). No deployment, no merge to `master`, no edits to `server/.env`, and `ensureIndexes.js` was NOT run on `learnnest`. No new npm packages were added (`node:zlib`, `node:crypto`, and `mongoose.mongo.BSON.EJSON` are built in / already installed).

## What Was Built

### 1. Razorpay Refunds (Admin Only, Test Mode Only)
- **Model:** `server/src/models/Refund.js` (`refunds` collection) + separated refund tracking fields on `server/src/models/Payment.js` (`refundedAmount`, `refundPendingAmount`, `unallocatedGatewayRefunded`, `unallocatedGatewayPending`, `unallocatedManualRefunded`, `allocatedGatewayRefunded`, `allocatedGatewayPending`).
- **Separate excess accounting (Requirements #1 & #2):** Gateway excess refunds never overwrite `Payment.unallocatedStatus` or mutate `Payment.unallocatedAmount`. Manual excess refunds record `unallocatedManualRefunded`, so partial gateway + partial manual excess refunds are never double-subtracted. Each scope (`unallocated_only` vs `allocated`) is capped independently.
- **Preview & live recalculation (Requirement #3):** `POST /api/v1/payments/:id/refund/preview` shows affected invoices, restored principal/fine, current IST late fines, and `closedAtPaidAmount` handling before confirmation. When a refund transitions to `processed`, invoice adjustments are recomputed from current live invoice data inside the locked transaction (`feeLockSeq`). `closedAtPaidAmount` future invoices never reopen.
- **Concurrency, timeout & recovery (Requirements #4 & #5):**
  - Pending reservation (`*GatewayPending`) is written atomically under `feeLockSeq` before calling Razorpay once (never blindly retried).
  - Clear 4xx rejections release the hold immediately; timeouts/5xx stay `pending` with `uncertainTimeout: true` and return HTTP `202`.
  - `POST /api/v1/refunds/:id/check-status` reconciles by `razorpayRefundId` or scans `fetchMultipleRefund` by `receiptTag`.
  - `POST /api/v1/refunds/:id/mark-failed` requires a prior not-found check, a 15-minute waiting period, and `confirm: true`, and performs one final Razorpay check before releasing the hold.
  - A confirmed `processed` status from Razorpay is applied **once even if previously marked `failed`** (`recoveredFromFailed: true`, alerting admins if reconciliation is needed).
- **Webhooks & dashboard refund flagging (Requirement #6):** `POST /api/v1/payments/webhook` handles `refund.created`, `refund.processed`, and `refund.failed` with `X-Razorpay-Event-Id` deduplication. Refunds initiated outside LearnNest (Razorpay Dashboard) matching one of our payments create a flagged `Refund` (`origin: 'dashboard'`, `needsManualReconcile: true`), reduce the safe refund cap to prevent double-refunds, and notify active admins.
- **Cross-module protections:** Bookkeeping reversal is blocked when pending/processed refunds exist (`409`); refunds are blocked when a reversal exists (`409`). Receipt PDFs show processed/pending refunds and **Net Retained**. Fee reports and UTF-8 BOM CSV list processed refunds on their own IST `processedDate` separate from reversals (`netCollected = gross - reversed - refunded`).
- **Accountant access:** None (`403 FORBIDDEN` via both `requireRole('admin')` and the central accountant allowlist).

### 2. Automatic Encrypted Database Backup
- **Service & Model:** `server/src/models/Backup.js` (`backups` collection) and `server/src/services/backup.service.js`.
- **Encryption & chunking:** Serializes collections with `mongoose.mongo.BSON.EJSON` (preserving `ObjectId`, `Date`, etc.), streams through `zlib.createGzip()`, encrypts each chunk (`<= 8 MB`, safely under Cloudinary Free's `10 MB` raw limit) with **AES-256-GCM** (`LNBK1` header + fresh random 12-byte IV + 16-byte auth tag), and uploads privately to Cloudinary (`resource_type: 'raw'`, `type: 'authenticated'`) under `learnnest/<dbName>/backups/<backupId>/part_XXX.enc`.
- **Encrypted manifest (Requirement #7):** Uploads `manifest.enc` alongside the chunks so recovery works using only Cloudinary credentials and `BACKUP_ENCRYPTION_KEY`, even if the source database is empty or lost.
- **Snapshot read concern (Requirement #9):** Collects `listCollections()` and `indexes()` outside the transaction, then opens a MongoDB `snapshot` read-only transaction for consistent document reads, falling back cleanly to `sequential_fallback` if unavailable. Atlas M0 probe confirmed **`snapshotMode: "snapshot"`** works on our cluster.
- **Retention & orphan safety:** Keeps last `BACKUP_RETENTION_COUNT` (default `7`) successful backups, pruning older objects only after a new backup succeeds. Mid-upload failures clean up partial chunks and mark `failed`. Orphan cleanup never scans `backups/`, explicitly skips `/backups/` public IDs, and treats non-pruned backup chunks/manifests as referenced.
- **Schedule & sleep catch-up:** Daily cron at `03:00 IST` plus `dbBackup` registered in `startupCatchUp.js` (strictly once per IST day, DB-locked). Respects `BACKUP_ENABLED=false` by default until `BACKUP_ENCRYPTION_KEY` is configured.
- **Standalone restore script (Requirement #8):** `server/scripts/restoreBackup.js` has **no `--drop-target` flag**, strictly refuses `learnnest` (case-insensitive) and the DB in `MONGODB_URI`, refuses any non-empty target DB, discovers `manifest.enc` directly from Cloudinary, verifies SHA-256 + GCM auth tags, restores documents + indexes, and verifies collection counts and preserved `ObjectId` / `Date` types.
- **Environment variables added (optional in `env.js`, placeholders in `server/.env.example`):**
  - `BACKUP_ENABLED` (default `false`)
  - `BACKUP_ENCRYPTION_KEY` (64 hex chars / 32 random bytes; store a copy securely outside Render)
  - `BACKUP_RETENTION_COUNT` (default `7`, range `1..30`)

### 3. Admin UI
- `client/src/features/fees/components/AdminRefundModal.jsx`: Summary metrics, dashboard-refund warning banner, separate scope selector, live impact preview before confirmation.
- `client/src/features/fees/components/AdminRefundsPanel.jsx`: Refunds tab on `/admin/fees` with status/origin filters, badges (`Pending`, `Timed out`, `Dashboard`, `Needs reconcile`, `Recovered`), `Check status`, and gated `Mark failed` modal.
- `client/src/features/fees/components/AdminFeeReportsPanel.jsx`: Adds `Refunded` stat card and `Refunded` / refund-count table columns.
- `client/src/features/comms/pages/AdminBackupsPage.jsx`: `/admin/backups` (linked from sidebar & Settings) displaying schedule/key/retention status, latest failure banner, limits/key-loss warnings, recent runs, and manual `Run Backup Now`.

## Real Verification Results
- **Full server suite (`npm --prefix server test`):** `31/32` test files, `151/152` tests passed in one run (`1249.50s` / `20m52s`).
  - `tests/enhancements97.test.js`: **6/6 passed** (`96.09s`), including accountant/non-admin `403`, separate manual vs gateway excess (full & partial), concurrent race + idempotency `409`, live preview + `closedAtPaidAmount`, timeout without blind retry + 15m wait + `mark-failed`, `processed`-after-`failed` recovery, dashboard refund flagging, receipt PDF + fee report CSV, AES-256-GCM wrong-key/tamper rejection, multi-chunk backup + retention + mid-upload cleanup, orphan exclusion, empty-DB standalone restore into a temp DB with matching counts and verified `ObjectId`/`Date` types, and `startupCatchUp` once-per-IST-day guard.
  - `tests/enhancements96.test.js`: **4/4 passed** (including Express mounted-route accountant introspection across all new refund/backup routes).
  - The single failure was an old hardcoded job list in `tests/startupCatchUp.test.js:33` (`['dailyQuiz', 'doubtAutoResolve', 'feeReminders']` missing `'dbBackup'`). Updated the assertion and re-ran `tests/startupCatchUp.test.js`: **4/4 passed** (`6.57s`).
- **Client production build (`npm --prefix client run build`):** Passed cleanly (`25.25s`). Note: pre-existing large chunk warning for `index` / `LiveClassPage` remains unchanged.
- **Browser verification (`360×800`, Light & Dark themes, on `learnnest_test`):**
  - `/admin/fees` (`Refunds` tab, `Payments` → `Refund` modal + `Preview Impact`, `Reports` tab) and `/admin/backups`: zero page-level horizontal overflow, high contrast in both Light and Dark modes, zero console errors. Temporary UI seed data was cleaned up (`CLEANUP_OK`).
  - Note: `page.evaluate` is disabled in the browser sandbox; overflow was verified via viewport (`360px`), document/container bounding-box widths (`345px` / `360px` modal), and horizontal wheel scroll (`0`).
- **Atlas snapshot probe:** Confirmed `snapshotMode: "snapshot"` succeeds on the cluster when `listCollections()` and `listIndexes()` run outside the transaction.
- **What was mocked / not run live:** Razorpay refund API calls and Cloudinary raw backup chunk uploads were mocked in automated tests. No live Razorpay dashboard refund or production `learnnest` backup upload was executed.

## Disaster Recovery Guide (Requirement #10)

### What Is NOT Backed Up
- Cloudinary-stored binary files themselves: avatars, student documents, syllabus PDFs, unit PDFs, subject books, study materials, assignment submissions, question images, doubt/chat attachments, and the institute logo. Only their MongoDB metadata and `publicId` references are stored in database backups.

### What Happens If `BACKUP_ENCRYPTION_KEY` Is Lost
- AES-256-GCM encryption cannot be bypassed or reset. All existing encrypted backups (`part_XXX.enc` and `manifest.enc`) become **permanently unreadable and unrecoverable**. Keep an offline copy of `BACKUP_ENCRYPTION_KEY` in a password manager outside Render.

### Step-by-Step Recovery Into a Brand-New Empty Database
1. Provision a **brand-new empty** MongoDB database (for example `learnnest_recovery_2027`). Never target `learnnest` or any non-empty database — `restoreBackup.js` refuses both and has no `--drop-target` flag.
2. Ensure `server/.env` (or shell env) has `MONGODB_URI`, `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`, and the original `BACKUP_ENCRYPTION_KEY`.
3. Run:
   ```bash
   node server/scripts/restoreBackup.js --source-db learnnest --target-db learnnest_recovery_2027
   ```
   *(Optionally add `--backup-id bk_...` to restore a specific snapshot; otherwise the newest `manifest.enc` in Cloudinary is used.)*
4. Inspect the JSON verification report printed by the script: confirm `allMatched: true`, `objectIdVerified: true`, and `dateVerified: true`.
5. Point `MONGODB_URI` to the recovered database (or rename/swap carefully in Atlas after verifying the app against the recovered DB) and run `npm --prefix server run check:integrity`.

### What Happens to Old Cloudinary Files If the Database Name Changes
- **Reads still work:** Private file downloads sign by the exact stored `publicId` (`learnnest/learnnest/...`), so existing avatars, PDFs, unit syllabus files, books, study materials, documents, and logo remain readable after restoring into a differently named DB.
- **Deletes & orphan cleanup are DB-scoped:** `isAssetInCurrentDbFolder()` refuses deleting any asset outside `learnnest/<currentDbName>/...`, and orphan cleanup only scans `learnnest/<currentDbName>/...`. New uploads go under `learnnest/<newDbName>/...`.
- **Recommendation:** If permanently switching to a new DB name, keep the old DB name in Cloudinary untouched (no automatic cleanup deletes it). If you want full unified orphan management, keep the original `learnnest` database name after rotating/swapping clusters or restoring into a fresh cluster with the same DB name.

## Follow-Up for Deployment
- Set `BACKUP_ENCRYPTION_KEY` (64-hex random string) in Render env and keep a safe offline copy, then set `BACKUP_ENABLED=true` when ready.
- Ensure Razorpay webhook subscribes to `refund.created`, `refund.processed`, and `refund.failed`.
- Run `ensureIndexes.js` on `learnnest` when deploying (adds `Refund` and `Backup` indexes).
