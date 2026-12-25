# LearnNest: Roadmap (all sections and future scope)

Read with the project rules, database design (v2.2), API list and final functionality list. This file says WHAT is built WHEN. Build only the part named in the current prompt.

## Version 1.0 sections

| Section | Name | Feature IDs | Prompts | Status |
|---|---|---|---|---|
| 1 | Foundation, login and users | A1-A5, B1, B2, B5, C1, K6, K8, K9 | 1.1, 1.2, 1.3 | Done (1.1, 1.2, 1.3 done) |
| 2 | Academics and teachers | B4, B6, C2-C4, D1-D4 | 2.1, 2.2, 2.3, 2.4 | In progress (2.1, 2.2, 2.3 done; 2.4 not started) |

### Section 2 breakdown
- **2.1** — Courses, subjects, batches, enrollments, teacher qualifications & remarks *(Done)*
- **2.2** — Smart syllabus: PDF upload, Gemini extraction, review editor, compare/confirm, role-scoped syllabus view *(Done)*
- **2.3** — Timetable, calendar, lectures, syllabus sync and forecast (rules in `docs/6_Syllabus_Sync_Rules.md`) *(Done)*
- **2.3** — Timetable, calendar, lectures, syllabus sync and forecast (rules in `docs/6_Syllabus_Sync_Rules.md`) *(Not started)*
- **2.4** — Teacher leave and substitutes *(Not started)*
| 3 | Fees and payments | J1-J7 | 3.1, 3.2 | Not started |
| 4 | Classes and attendance (live, recording) | E1-E4, F1-F7 | 4.1, 4.2, 4.3 | Not started |
| 5 | Study and tests | G1-G9 | 5.1, 5.2, 5.3 | Not started |
| 6 | Doubts, communication and AI | A6, H1-H7, I1-I4 | 6.1, 6.2, 6.3 | Not started |
| 7 | Dashboards, reports and website | B3, K1-K5, K7 | 7.1, 7.2 | Not started |
| 8 | Final testing and deployment | All | 8.1, 8.2 | Not started |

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

## Future enhancements (after Version 1.0; do not build now)

| ID | Enhancement |
|---|---|
| FE1 | Whiteboard and annotation in live classes; share PDFs inside the class |
| FE2 | Gamification: badges, XP rewards, batch competitions |
| FE3 | Parent-teacher meeting booking |
| FE4 | Teacher salary records and performance tracking |
| FE5 | Descriptive, numerical, fill-in-the-blank and section-wise exams |
| FE6 | Chapter-wise learning paths and video timestamps |
| FE7 | Similar solved doubts and doubt response-time tracking |
| FE8 | AI topic summaries and video suggestions |
| FE9 | Admin-configurable permissions and accountant role |
| FE10 | Razorpay refunds and automatic database backup |
| FE11 | Video quality selection and stronger video protection |
| FE12 | PWA, native mobile app, multiple institutes, student ID card with QR |

Design Version 1.0 so these can be added later, but do not create their collections, fields or screens yet.
