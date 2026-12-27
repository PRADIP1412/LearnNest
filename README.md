# LearnNest

Smart tuition management system built with the MERN stack (JavaScript only) for a single institute teaching **Std 1–12**, supporting four roles: `admin`, `teacher`, `student`, and `parent`.

> **AI Compliance Note:** LearnNest teaches Std 1–12. Under Google's terms, AI features are not for school students, so **`aiEnabled` defaults to OFF (`false`)** and gates all Gemini uses (including syllabus extraction, student chat, and teacher question drafts). Manual entry works with AI off. When enabled by an administrator, student AI chat is strictly restricted to learners aged **18+** by date of birth.

## Folder Structure

```text
LearnNest/
  docs/                 Project documents and part summaries
  client/               React + Vite + Tailwind CSS v4 frontend
    src/
      app/              Router, providers, responsive AppShell
      components/ui/    Reusable design-system components
      features/         Feature modules (pages, components, api hooks)
      lib/              Axios, Socket.IO, formatters, theme helpers
      styles/           Tailwind v4 theme tokens (calm study desk)
  server/               Node.js + Express + Mongoose + Socket.IO backend
    src/
      config/           Env loader and MongoDB connection
      models/           Mongoose schemas (added from Section 1.2+)
      middlewares/      Error handler, validation, rate limiter
      utils/            Response, pagination, date (IST), money (paise)
      jobs/             Scheduled jobs (added in later sections)
      sockets/          Socket.IO initialization and events
      modules/          Feature modules (routes, controller, service, validation)
    scripts/            Utility scripts (check:services)
    tests/              Vitest + Supertest integration and unit tests
```

## Setup

1. Install dependencies in root, server, and client:
   ```bash
   npm install
   npm install --prefix server
   npm install --prefix client
   ```
2. Copy `.env.example` to `.env` in both `server/` and `client/` and fill in your values.
3. Verify external service connections:
   ```bash
   npm run check:services
   ```

## Scripts

- `npm run dev` — Run server and client together
- `npm run dev:server` — Run Express API only (`http://localhost:5000`)
- `npm run dev:client` — Run Vite client only (`http://localhost:5173`)
- `npm run build` — Build client for production
- `npm run test` — Run server Vitest + Supertest suite
- `npm run check:services` — Check MongoDB, Cloudinary, Razorpay, Brevo, Gemini, and LiveKit connectivity
