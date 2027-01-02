# LearnNest: Roadmap (all sections and future scope)

Read with the project rules, database design (v2.2), API list and final functionality list. This file says WHAT is built WHEN. Build only the part named in the current prompt.

## Version 1.0 sections

| Section | Name | Feature IDs | Prompts | Status |
|---|---|---|---|---|
| 1 | Foundation, login and users | A1-A5, B1, B2, B5, C1, K6, K8, K9 | 1.1, 1.2, 1.3 | Done (1.1, 1.2, 1.3 done) |
| 2 | Academics and teachers | B4, B6, C2-C4, D1-D4 | 2.1, 2.2, 2.3, 2.4 | Done (2.1, 2.2, 2.3, 2.4 done) |
| 3 | Fees and payments | J1-J7 | 3.1, 3.2 | Done (3.1, 3.2 done) |
| 4 | Classes and attendance (live, recording) | E1-E4, F1-F7 | 4.1, 4.2, 4.3 | Done (4.1, 4.2, 4.3 done) |
| 5 | Study and tests | G1-G9 | 5.1, 5.2, 5.3 | Done (5.1, 5.2, 5.3 done) |
| 6 | Doubts, communication and AI | A6, H1-H7, I1-I4 | 6.1, 6.2, 6.3, 6.4 | Done (6.1, 6.2, 6.3, 6.4 done) |
| 7 | Dashboards, reports and website | B3, K1-K5, K7 | 7.1, 7.2 | Done (7.1, 7.2 done) |
| 8 | Final testing and deployment | All | 8.1, 8.2 | In progress (8.1 done, 8.2 stage 1 done / stage 2 paused) |
| 9 | Post-v1.0 enhancements *(branch: `enhancements`)* | FE2–FE7, FE9 (accountant role), FE10, FE12 (PWA & ID card) | 9.1–9.8 (9.5 moved to future scope) | Done (9.0, 9.1, 9.2, 9.3, 9.4, 9.6, 9.7, 9.8 done; 9.5 future scope) |

### Section 2 breakdown
- **2.1** — Courses, subjects, batches, enrollments, teacher qualifications & remarks *(Done)*
- **2.2** — Smart syllabus: PDF upload, Gemini extraction, review editor, compare/confirm, role-scoped syllabus view *(Done)*
- **2.3** — Timetable, calendar, lectures, syllabus sync and forecast (rules in `docs/6_Syllabus_Sync_Rules.md`) *(Done)*
- **2.4** — Teacher leave, substitutes, dynamic needs-cover, workload & notifications *(Done)*

### Section 9 breakdown *(local branch `enhancements`, branched from `v1.0`)*
- **9.0** — Safe start: baseline verification, `v1.0` tag, local `enhancements` branch & roadmap update *(Done)*
- **9.1** — **FE7 & FE6**: Similar solved doubts, doubt response-time tracking, chapter-wise learning paths & video timestamps *(Done)*
- **9.2** — **FE2**: Gamification — badges, XP rewards & batch competitions *(Done)*
- **9.3** — **FE3 & FE12 (partial)**: Parent-teacher meeting booking, installable PWA & student ID card with QR *(Done)*
- **9.4** — **FE5**: Descriptive, numerical, fill-in-the-blank & section-wise exams *(Done)*
- **9.5** — **FE1**: Whiteboard & annotation in live classes; share PDFs inside the class *(Moved to future scope)*
- **9.6** — **FE4 & FE9 (partial)**: Teacher salary records, performance tracking & accountant role *(Done)*
- **9.7** — **FE10**: Razorpay refunds & automatic database backup *(Done)*
- **9.8** — Full testing, regression & verification for Section 9 *(Done)*

## Where the PW-style features are
- Live classes, screen share, class chat, raise hand, YouTube backup: section 4
- Recording, recorded videos, resume, speed, polls, video bookmarks, watermark: section 4
- Notes, assignments, DPP, tests, daily quiz, streaks, rank, leaderboard: section 5
- Doubt solving, batch and teacher chat, AI chatbot, revision loop: section 6

## Built early because later sections depend on it
- Section 1: upload signing, email (Brevo), notification service, activity log.
- Section 2: the lectures collection and basic lecture APIs (needed for substitutes, extra and cancelled classes).
- Section 4: Socket.IO, conversations and messages (class chat). Section 6 reuses them.
- Every section: its own search, filters, pagination and role checks.

## Trial runs
Connection test for all services in 1.1. LiveKit and long-recording trial at the start of 4.2. Razorpay test payment at the start of 3.2.

## Future scope (not scheduled in Section 9)

| ID | Enhancement | Status |
|---|---|---|
| FE1 | Whiteboard & annotation in live classes; share PDFs inside the class *(9.5)* | Future scope |
| FE8 | AI topic summaries and video suggestions | Future scope |
| FE9 | Admin-configurable permissions *(accountant role moved to 9.6)* | Future scope |
| FE11 | Video quality selection and stronger video protection | Future scope |
| FE12 | Native mobile app and multiple institutes *(PWA & ID card moved to 9.3)* | Future scope |
