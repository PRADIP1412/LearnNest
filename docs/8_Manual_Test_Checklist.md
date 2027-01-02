# LearnNest — Manual Test & Go-Live Checklist

This checklist covers items that **cannot be verified solely with mocked automated tests** or require **your own credentials, hardware, or judgment** before pushing, deploying, or using real data.

---

## 1. Security & Credentials (Do FIRST Before Pushing / Deploying)

- [ ] **Rotate every API key / secret that was ever shared in a chat**, and update `server/.env` (and your hosting provider's env vars) with the new values:
  - [ ] MongoDB Atlas database user password (`MONGODB_URI` & `MONGODB_URI_TEST`)
  - [ ] `JWT_SECRET` (generate a fresh 64-byte random hex string)
  - [ ] Cloudinary API key & secret (`CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`)
  - [ ] Razorpay test key & secret (`RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`)
  - [ ] Brevo API key (`BREVO_API_KEY`)
  - [ ] Gemini API key (`GEMINI_API_KEY`)
  - [ ] LiveKit API key & secret (`LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`)
- [ ] **Change the admin password** immediately after rotating credentials (sign in as admin → Profile → Change Password; do not keep the original seed password).
- [ ] **Restrict MongoDB Atlas Network Access** — remove the temporary `0.0.0.0/0` allowlist entry and allow only your own IP and your backend host's outbound IPs.
- [ ] **Never commit secrets**: confirm `git status` shows no `.env`, `content/`, or `tmp/` files before pushing.
- [ ] **Confirm `server/.env` stays private** and configure production secrets exclusively in your host's environment panel (e.g., Render / Railway / Fly).
- [ ] **Run `npm run check:services`** (inside `server/`) after rotating keys and confirm `6/6 PASS`.
- [ ] **Test database separation**: ensure production `MONGODB_URI` (`learnnest`) and test `MONGODB_URI_TEST` (`learnnest_test`) and demo (`learnnest_demo`) always use distinct database names.

---

## 2. Live Third-Party Service Smoke Tests

Automated tests mock external services. Verify each live integration once manually:

### LiveKit Live Classes & Browser Recording (`F1`, `F2`, `F5`, `E4`)
- [ ] Open a scheduled class as **teacher** (desktop Chrome) and **student** (second browser/incognito or phone).
- [ ] Confirm camera, microphone, screen share, audio clarity, and reconnect after toggling Wi-Fi off/on for 5 seconds.
- [ ] Test **Raise Hand** → teacher grants mic only → student speaks → teacher revokes / Mute All → student cannot unmute.
- [ ] Test **Remove & block** → verify removed student cannot rejoin with their old link/token.
- [ ] Test **Live chat** (Socket.IO) + **Live poll** (student votes once, sees results after poll closes).
- [ ] Test **Switch to YouTube backup** mid-class → verify students see the fallback video cleanly.
- [ ] Test **Start Recording** (screen share + mic, `REC` indicator visible to both teacher and student) → **End Class** → verify each part downloads cleanly from IndexedDB and plays back with sound.
- [ ] Paste the unlisted YouTube recording link (embedding allowed) → verify eligible student sees **Watch Recording**, bookmark + resume + speed work, and **watermark** stays visible in fullscreen.
- [ ] *(Known limit)* Confirm students understand copying the unlisted YouTube URL or OS-level screen recording cannot be technically prevented.

### Razorpay Test Mode & Webhooks (`J2`, `J6`)
- [ ] Verify `RAZORPAY_KEY_ID` starts with `rzp_test_` (production live keys are blocked by design).
- [ ] As student/parent, complete a **real test-mode payment** (UPI/card test credentials) and confirm single receipt generation, instant ledger update, and in-app notice.
- [ ] Close the checkout tab mid-flow and verify **"Check status"** recovers the payment cleanly once captured.
- [ ] Confirm webhook URL points to `https://<your-backend-domain>/api/v1/payments/webhook` with raw JSON body and matching `RAZORPAY_WEBHOOK_SECRET`.
- [ ] Open a downloaded receipt PDF and verify the rupee symbol (`₹`) and amounts match the ledger.

### Brevo Email Delivery (`A3`, `H6`, `J6`)
- [ ] Trigger **Forgot Password** for a real test inbox → verify email arrives, reset link works once, and expires after 30 minutes.
- [ ] Verify a **shared parent email** across two siblings receives two separate reset links naming each username.
- [ ] Send an **Announcement** with *"Also send email"* ticked → confirm delivery and daily cap/reserve behavior.
- [ ] Verify **email opt-out preferences** stop regular alerts while security/password-reset mail still delivers.

### Cloudinary Private Delivery & DB Isolation (`B2`, `D1`, `G1`, `G2`, `K7`)
- [ ] Upload a real **avatar** (PNG/JPG) and replace it once → confirm old avatar is removed.
- [ ] Upload a real **Institute Logo** (PNG/JPG) in Admin Settings → confirm it appears on public landing page, header, receipts, and report cards.
- [ ] Upload a **student document** (PDF/PNG), open the expiring link, wait past TTL (10 min), and confirm the expired link fails.
- [ ] Confirm a library PDF (`Std 10` unit PDF or textbook) opens properly from `Syllabus View`.
- [ ] Verify `node server/scripts/checkIntegrity.js learnnest` still reports `issuesCount: 0` and `1268` live library assets.

### Gemini AI (Only If Enabled for 18+ Adult Learners) (`I3`, `I4`, `2.2`)
- [ ] Keep **AI Features OFF** by default for Std 1–12 school students (per Google's terms).
- [ ] If testing with made-up data and an 18+ account: briefly toggle ON → verify syllabus extraction, tutor chat (no PII sent; distress message shows **Tele-MANAS `14416`** and **Emergency `112`** only), and question drafts (saved unapproved) → toggle OFF again.

---

## 3. Gujarati / Hindi Visual & PDF Review

- [ ] Open a **receipt PDF** and a **report card PDF** containing **Gujarati** and **Hindi** student/institute names.
- [ ] Inspect conjuncts/matras closely: PDFKit embeds Noto Gujarati and Noto Devanagari fonts (no tofu boxes), **but lacks HarfBuzz OpenType shaping**, so complex Indic conjuncts may render imperfectly. Decide whether the visual result is acceptable or if a HarfBuzz-capable renderer is desired post-v1.0.
- [ ] Export **Students / Attendance / Performance / Fees CSV** containing Gujarati names and open in Microsoft Excel → confirm UTF-8 BOM displays characters cleanly and formula characters (`=`, `+`, `-`, `@`) are escaped.

---

## 4. Real Device, Accessibility & Browser Matrix

- [ ] Test on a real **Android/iOS phone** (not just desktop DevTools 360px): login, mobile drawer, today's classes quick attendance logging (one-thumb), live class view, test player timer, and receipt download.
- [ ] Test on **Firefox / Safari** if your users use them (especially MediaRecorder codec support for live class recording).
- [ ] Verify keyboard navigation: **Skip to main content** link on Tab, focus trapped inside **Modal** and **Drawer**, `Escape` closes dialogs and restores focus.

---

## 5. Pre-Deployment Sanity Checks

- [ ] `CLIENT_URL` on backend matches the exact deployed frontend origin (HTTPS, no trailing slash).
- [ ] `VITE_API_URL` and `VITE_SOCKET_URL` on frontend match the deployed backend domain (HTTPS/WSS).
- [ ] Express `trust proxy` matches your host's proxy hop count (`1` for Render).
- [ ] Confirm **demo database (`learnnest_demo`)** is **never** connected to the production deployment.
- [ ] Confirm scheduled jobs (`feeReminder`, `liveClass`, `studyReminders`) run properly without duplicate emails/quizzes after restarts.
- [ ] Take a fresh MongoDB Atlas backup/snapshot before onboarding real students.
- [ ] Review documented limits (accepted for v1.0):
  1. PDFKit lacks HarfBuzz Indic shaping for complex Gujarati/Hindi conjuncts.
  2. Vite production bundle emits >500 kB chunk warnings for `index-*.js` (`557 kB`) and `LiveClassPage-*.js` (`659 kB`).
  3. Unlisted YouTube recording URLs cannot be prevented from being copied or screen-recorded by viewers.

---

## 6. Section 9 (`enhancements` Branch) Deployment & Live Checks

- [ ] **Run `npm run ensure:indexes --prefix server` on deployment** (creates missing indexes on `learnnest`, including `salaries`, `refunds`, `backups`, `shareddoubts`, `competitions`, `ptmslots`, and `studentidcards`).
- [ ] **Confirm new backup environment variables** in Render (and keep a copy of the key offline outside Render):
  - [ ] Generate a fresh 64-hex `BACKUP_ENCRYPTION_KEY` (`node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`). Store it in a password manager — losing it makes existing backups permanently unreadable.
  - [ ] Set `BACKUP_ENABLED=true` once the key is saved, and `BACKUP_RETENTION_COUNT=7` (optional default).
  - [ ] Trigger one manual backup from `/admin/backups` and confirm it appears as `Success` with `Snapshot` mode and private authenticated raw chunks in Cloudinary.
  - [ ] Test one real restore into a brand-new **empty** DB (`node server/scripts/restoreBackup.js --source-db learnnest --target-db learnnest_restore_check`) and verify counts/types, then drop the temp check DB.
- [ ] **Razorpay refund webhooks (`FE10`):**
  - [ ] Subscribe your Razorpay webhook to `refund.created`, `refund.processed`, and `refund.failed` (in addition to `payment.captured`, `order.paid`, `payment.failed`).
  - [ ] Run one small real test-mode refund in LearnNest and confirm receipt PDF (`Refunds` + `Net Retained`) and fee reports (`Refunded` column).
  - [ ] Issue one test-mode refund directly in the Razorpay Dashboard on a LearnNest test payment and verify it is flagged (`Dashboard` / `Needs reconcile`) and notifies admins.
- [ ] **PWA check on a real phone (`FE12`):**
  - [ ] Install the production build (Vercel HTTPS) to the home screen.
  - [ ] Toggle Airplane mode and verify the offline fallback page loads cleanly with no cached private API responses.
  - [ ] Deploy a new build and confirm the `"Update available"` banner appears without auto-reloading during a live class/test/payment/upload.
- [ ] **Student ID card QR scan on a real phone camera (`FE12`):**
  - [ ] Download a student's ID card PDF and scan the QR code with a phone camera.
  - [ ] Confirm scanning opens `/verify-id/<token>`, requires admin/teacher login, and shows `Valid` (and `Revoked` / `Expired` after revocation or academic-year mismatch).
- [ ] **Accountant & salary check (`FE4`, `FE9`):**
  - [ ] Verify the `accountant` account sees only fee desk & salaries (blocked from doubts, chats, remarks, tests, teacher performance, refunds, and backups).
  - [ ] Generate and download one salary slip PDF and check CSV export opens cleanly in Excel.
- [ ] **Live class check (`F1`, `F2`, `F5`):** Re-verify LiveKit audio/video/screen share/recording/YouTube fallback on two real devices after deployment *(FE1 whiteboard/PDF sharing moved to future scope).*

