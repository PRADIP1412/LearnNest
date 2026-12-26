# LearnNest — Live Class & Recording Flow (v1.0)

This document is the authoritative specification for **Section 4, Prompt 4.2** (live classes, browser recording, ordered YouTube recording links, and suggested attendance) and records the exact scope deferred to **Prompt 4.3**.

---

## 1. Live Class Flow (4.2 — F1, F2, E4)

- **Start Class (Teacher only):**
  - Assigned teacher (or assigned substitute when covered) gets a **Start Class** button starting **10 minutes before `startAt`**.
  - Cancelled classes cannot be started. While `status === 'live'`, the class cannot be cancelled, rescheduled, re-assigned, cover-modified, or dropped by batch date shrink/holidays.
  - Teacher has **Start Class** and **End Class** — **no Leave button**.
  - Warn teacher (`beforeunload`) before closing/refreshing the tab while live or recording.
- **Auto-end & Restart:**
  - If the teacher disconnects, students see **"Waiting for teacher"**. Teacher's recording stops and preserves its saved part in IndexedDB. When the teacher returns, the class continues and recording can restart as the **next part**.
  - Auto-end triggers after **15 minutes** of teacher absence (hard cap: 120 min past `endAt`).
  - Auto-end is checked both by a **1-minute background job** (outside `NODE_ENV=test`) **and on every read** of the lecture (in case the server slept).
  - A class ended by mistake or by auto-end can be **restarted by the teacher before `endAt`**, preserving its chat (`conversations` + `messages`) and server-confirmed presence history.
- **Join Live (Students — one click):**
  - Eligible students (active enrolment in batch, taking the subject) receive an in-app notification and a **Join Live** button on the class card.
  - One click opens the classroom — **no display names or room codes to type**.
  - Mic and camera are **off** and hard-blocked by LiveKit grant (`canPublish: false, canPublishSources: []`).
  - **Student screen contains only:** live video/screen (or YouTube backup player), live chat, raise hand, leave, and a small **`REC`** label when recording. Nothing technical, no logs, no usage counters.
  - A student leaving affects only that student; they can rejoin freely while live (unless removed & blocked).
- **Teacher Controls (no logs, no test tools, no usage counters):**
  - Camera (optional), Mic, Screen Share (+ optional system audio), Record (`REC`), Raised Hands queue (grant/revoke **microphone only** — never camera or screen share), Mute All, Remove & Block Rejoin, Chat Enable/Disable, Delete Chat Message, Switch to YouTube Backup (live `youtubeId`), End Class.
- **Admin & Parent:**
  - Admin can observe (`canPublish: false`).
  - Parents cannot join live classes (`403`).
- **End Class (with confirmation):**
  - Confirmation modal required.
  - Stops and saves any active recording part to IndexedDB.
  - Disconnects everyone, deletes the LiveKit room (invalidating old tokens), closes class chat, marks `status = 'completed'` (and bumps room epoch/name so old tokens can never rejoin).
  - Students see **"Class ended"**.
  - Teacher is taken directly to **attendance & topic logging** (with live-suggested attendance pre-filled for review, never auto-confirmed).
  - After End Class, teacher is offered downloads for each saved recording part with a clear filename (`<batch>-<subject>-<date>-part<N>.webm`).

---

## 2. Security, Presence & Suggested Attendance Rules

1. **Never expose `LIVEKIT_API_SECRET`.** Server issues short-lived LiveKit JWTs only to verified eligible users.
2. **Server-confirmed presence only:** Presence seconds (`joinedSec`) are accumulated **only while LiveKit confirms the participant is in the room** (`RoomServiceClient.listParticipants`). Client heartbeats alone are never proof of presence.
3. **Removed / ineligible re-kick:** Any removed (`blockedUserIds`) or newly ineligible user who reconnects with an old token is rejected on join and **removed again** during LiveKit participant sync.
4. **Mid-class YouTube backup:** If the class switches to YouTube backup (`mode: 'youtube'`), **do not suggest anyone as absent**; mark `liveSuggestionsIncomplete: true`.
5. **No premature effects or alerts:** Live attendance suggestions (`source: 'live'`, `confirmed: false`) never count in percentages, never lock the class, never trigger absent/low-attendance notices, and never overwrite `confirmed: true` / manual marks until the teacher explicitly confirms/saves.
6. **Class chat:** Uses `conversations` (`kind: 'lecture'`) and `messages` with JWT-authenticated Socket.IO rooms, per-user rate limit (5 messages / 10s), soft-delete by teacher/admin, and disable/enable toggle.
7. **Graceful errors:** Clear handling for mic/camera denied (class continues without camera), dropped network, duplicate device, LiveKit free-tier limit, and LiveKit unavailable (`503` with YouTube backup fallback).

---

## 3. Recording (Teacher's Browser — IndexedDB)

- Teacher toggles **Record**; a small **`REC`** indicator is visible to everyone in the room.
- Records **shared screen** (or **camera** if no screen is shared) combined with **teacher mic** and **any granted student mic** (mixed via Web Audio API). Works completely without a camera.
- **Changing the video source** (screen ↔ camera, or teacher disconnect/reconnect) stops the current part and starts a new part (`part 1`, `part 2`, ...).
- Streams chunks into **IndexedDB** as recording runs (`timeslice` chunks) so a tab crash or page refresh does not wipe recorded video.
- Checks `navigator.storage.estimate()` and warns when storage is low.
- On refresh/crash recovery, offers saved parts for download right away.
- Keeps saved parts in IndexedDB **until the teacher confirms deletion**.
- After **End Class**, displays download buttons for every part with clear filenames.
- **End Class save order:** First stop the recording and wait for chunks to finish saving into IndexedDB, **then** end the class on the server. If saving fails, warn the teacher clearly while still allowing End Class to proceed.
- **External end stops recorder:** If the class ends from anywhere else (auto-end, or a restart/end from another tab/device), the teacher's recorder automatically stops and saves its part cleanly.
- **Single recorder lock:** Only **one tab or device** can record a class at a time (enforced via server-side `recordingLockId` returning `409 RECORDING_ALREADY_ACTIVE` if another tab/device is actively recording).
- **Per-teacher privacy across logout:** Saved IndexedDB parts are scoped strictly by `ownerUserId` (the teacher who recorded them). Even on a shared computer, other accounts never see them, and logout never deletes them. Only explicit teacher confirmation deletes saved parts.
- **Unsupported or full browser storage:** If `MediaRecorder`/`IndexedDB` is unsupported or storage is full (`QuotaExceededError`), display a clear non-blocking message and **keep the live class running**.

---

## 4. Ordered YouTube Recording Links (Separate from Live Backup)

- Stored in `lectures.recordingParts[]` (`{ _id, title, youtubeId, order, addedBy, addedAt }`), completely separate from `lectures.youtubeId` (live backup link).
- Teacher (assigned/substitute) or admin can add, edit, reorder, and remove links; server validates strict YouTube URLs/11-char IDs.
- UI explains: **"Unlisted, embedding allowed"**.
- Eligible students (active/enrolled in batch & taking subject, or previously attended/missed that lecture) get **one notification** when the first recording link is saved, plus a **Watch Recording** button on the class card and in **Missed Topics**. Everyone else gets `403`.
- Before links are added, show **"Recording not available yet"**.
- Remind the teacher **once after 24 hours** if a completed live class still has no recording links.

---

## 5. Deferred to Prompt 4.3 (DO NOT BUILD IN 4.2)

- **Recorded Lectures page** with filters (batch, subject, date, search).
- **Resume watching** (`watchProgress`), **playback speed** controls.
- **"Caught up through recording"** status on Missed Topics once most of the video is watched *(attendance stays `absent`!)*.
- **Polls** during live/recorded classes (`lectures.polls`).
- **Video bookmarks** (`bookmarks`).
- **Student-name watermark** overlay.
