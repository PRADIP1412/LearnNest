# LearnNest: Project Rules and Design System (v1.0)

Read this file, the database design and the API list before writing code. If something conflicts or is missing, stop and ask. Do not invent collections, fields or endpoints.

## 1. Project
Smart tuition management system for ONE institute teaching **Std 1–12**. Roles: admin, teacher, student, parent. Web only, responsive. JavaScript only (no TypeScript).
- **AI compliance note:** Under Google's terms, Gemini AI features are **not intended for school students**. Therefore `settings.aiEnabled` defaults to **OFF (`false`)** and gates **every** Gemini feature (syllabus PDF extraction, student chat, and teacher question draft generation). When off, nothing is sent to Gemini and manual entry still works. When enabled, student AI chat is strictly gated to learners aged **18+** by date of birth.

## 2. Stack
- Client: React + Vite, Tailwind CSS v4, React Router, TanStack Query, Axios, React Hook Form + Zod, Chart.js (react-chartjs-2), lucide-react, socket.io-client, LiveKit React components
- Server: Node.js, Express, Mongoose, Zod, jsonwebtoken, bcryptjs, helmet, cors, express-rate-limit, Socket.IO, Cloudinary, Razorpay, livekit-server-sdk, Google Gen AI SDK, pdfkit, csv-parse, node-cron
- Email: Brevo HTTPS API (never SMTP)
- Tests: Vitest + Supertest, on a separate test database
- Use current stable versions and follow their current documentation. Ask before adding any other package.

## 3. Folder structure
    learnnest/
      docs/                 project documents and summaries
      client/src/
        app/                router, providers, layouts
        components/ui/      shared components
        features/<module>/  pages, components, api hooks
        lib/                axios, socket, formatters
        styles/index.css    theme tokens
      server/src/
        config/  models/  middlewares/  utils/  jobs/  sockets/
        modules/<module>/   routes, controller, service, validation
        app.js  server.js
      server/tests/

## 4. Backend rules
- Base path /api/v1. One resource, shared by all roles; filter by the logged-in user.
- Flow: route -> auth -> role -> validate (Zod) -> controller -> service. Ownership is checked in the service.
- Success: {success:true, data, meta}. Error: {success:false, error:{code, message, fields}}. One central error handler; no stack traces to the client.
- Never pass req.body straight into create or update. Pick allowed fields per role.
- Secrets and salary-like private fields use select:false.
- Paginate every list (default 20, max 100). Use lean() and select only needed fields. No database queries inside loops.
- Use transactions for payments, transfers and promotion. Capacity uses an atomic conditional update.
- Money in paise. Store UTC; calculate "today" in Asia/Kolkata.
- Login token: JWT sent as a Bearer header, expires in 1 day, checked against tokenVersion and user status.
- Uploads go to Cloudinary using a signed request; check type and size. Private files use protected delivery.
- Scheduled jobs must be safe to run twice.

## 5. Frontend rules
- All server data through TanStack Query hooks in features/<module>/api. No duplicate calls; invalidate only affected keys.
- Lazy-load routes. Load LiveKit and charts only on the pages that use them.
- Debounce search by 300 ms. Disable buttons while saving.
- Every screen has loading, empty, error and success states. Confirm before destructive actions.
- Protected routes by role. The server is still the real check.
- Reusable components: Button, Input, Select, Textarea, DatePicker, FileUpload, Modal, Drawer, Table, Pagination, Card, StatCard, Badge, Tabs, Toast, Skeleton, EmptyState, ErrorState, Avatar, PageHeader.

## 6. Design system: "calm study desk"
Deep teal for actions, warm amber for highlights, paper-like light mode, slate dark mode. No pure white or black backgrounds, no neon gradients.

| Token | Light | Dark |
|---|---|---|
| bg | #F7F6F2 | #12181C |
| surface | #FFFEFB | #1A2227 |
| text | #1F2A30 | #E6E3DC |
| muted | #5B6770 | #9AA6AD |
| border | #E3E0D8 | #2C373E |
| primary | #0F766E | #2DD4BF |
| on-primary | #FFFFFF | #06201D |
| accent | #A34F0A | #F5B454 |
| success | #1E7A46 | #5FD08F |
| danger | #B3261E | #FF8A80 |

- Define tokens as CSS variables and map them into Tailwind's theme. Components use token classes only, never raw hex.
- Theme switch: Light, Dark, System. Save the choice and apply it before first paint.
- Fonts: "Plus Jakarta Sans" headings, "Inter" body. Body 16px; table text at least 14px.
- Radius: 12px cards, 8px inputs. Spacing on a 4px grid. Soft shadows in light, borders in dark.
- Layout: sidebar on desktop, drawer and bottom navigation on mobile. Tables become cards below 640px. Works from 360px wide.
- Accessibility: visible focus, labels on inputs, keyboard support, never colour alone for status, respect reduced motion.
- Signature element: a "study loop" progress ring on the student dashboard for revision due.

## 7. Environment variables
server/.env: PORT, NODE_ENV, CLIENT_URL, MONGODB_URI, JWT_SECRET, CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, CLOUDINARY_API_SECRET, RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET, RAZORPAY_WEBHOOK_SECRET, BREVO_API_KEY, MAIL_FROM, GEMINI_API_KEY, GEMINI_MODEL, LIVEKIT_URL, LIVEKIT_API_KEY, LIVEKIT_API_SECRET
client/.env: VITE_API_URL, VITE_SOCKET_URL
Commit only .env.example. Stop at startup if a required value is missing. Never print secrets.

## 8. Working rules
- Build only the part asked for. Plan first, then code. Do not rewrite finished parts without saying why.
- No mock data in the app, no "TODO" placeholders. Demo data only through a seed script.
- A part is done when: build passes, tests pass, role checks are tested, mobile and both themes are checked.
- Commit locally after each tested part. Do not push to GitHub.

## 9. Summary after every part
Save as docs/summaries/part-XX.md and show it:
1. Features done (IDs)
2. Files added or changed
3. Endpoints built
4. Collections and fields used
5. Tests run, with real results
6. Not done, known issues, assumptions
7. Manual steps for me
Never report a test as passed if it was not run.
