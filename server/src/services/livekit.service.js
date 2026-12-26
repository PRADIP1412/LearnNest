import { AccessToken, RoomServiceClient, TrackSource } from 'livekit-server-sdk';
import { getEnv } from '../config/env.js';
import { AppError } from '../middlewares/errorHandler.js';

// Test override hook (keeps server/.env untouched and lets Vitest mock LiveKit cleanly).
let clientOverride = null;

export function setLiveKitClientOverride(mockAdapter) {
  clientOverride = mockAdapter || null;
}

function getConfig() {
  const env = getEnv();
  const wsUrl = env.LIVEKIT_URL;
  const apiKey = env.LIVEKIT_API_KEY;
  const apiSecret = env.LIVEKIT_API_SECRET;
  if (!wsUrl || !apiKey || !apiSecret) {
    throw new AppError(
      'Live video service is not configured right now. You can switch to a YouTube backup link.',
      { statusCode: 503, code: 'LIVEKIT_UNAVAILABLE' }
    );
  }
  const hostUrl = wsUrl.replace(/^wss:\/\//i, 'https://').replace(/^ws:\/\//i, 'http://');
  return { wsUrl, hostUrl, apiKey, apiSecret };
}

function mapLiveKitError(err, fallback = 'Live video service is temporarily unavailable.') {
  if (err instanceof AppError) return err;
  const msg = String(err?.message || err || '');
  const status = err?.status || err?.code || '';
  if (
    status === 429 ||
    /quota|limit|resource_exhausted|too many|429/i.test(msg)
  ) {
    return new AppError(
      'Live class free-tier limit reached. Switch to a YouTube backup link to continue class.',
      { statusCode: 429, code: 'LIVEKIT_LIMIT_REACHED' }
    );
  }
  return new AppError(`${fallback} You can switch to a YouTube backup link.`, {
    statusCode: 503,
    code: 'LIVEKIT_UNAVAILABLE',
  });
}

function getRoomClient() {
  const cfg = getConfig();
  return new RoomServiceClient(cfg.hostUrl, cfg.apiKey, cfg.apiSecret);
}

/**
 * Issues a short-lived LiveKit participant token (default 20 minutes).
 * Never exposes LIVEKIT_API_SECRET.
 */
export async function issueRoomToken({
  roomName,
  identity,
  name,
  role,
  canPublish = false,
  canPublishSources = [],
  ttl = '20m',
}) {
  if (clientOverride?.issueRoomToken) {
    return clientOverride.issueRoomToken({
      roomName,
      identity,
      name,
      role,
      canPublish,
      canPublishSources,
      ttl,
    });
  }

  const cfg = getConfig();
  try {
    const token = new AccessToken(cfg.apiKey, cfg.apiSecret, {
      identity,
      name,
      ttl,
      metadata: JSON.stringify({ role }),
    });
    token.addGrant({
      roomJoin: true,
      room: roomName,
      canSubscribe: true,
      canPublish: Boolean(canPublish),
      canPublishData: false, // Chat goes through authenticated Socket.IO, never raw LiveKit data channels
      canPublishSources: canPublish ? canPublishSources : [],
    });
    const jwt = await token.toJwt();
    return { url: cfg.wsUrl, token: jwt };
  } catch (err) {
    throw mapLiveKitError(err, 'Could not generate live class access token.');
  }
}

export function getTeacherPublishSources() {
  return [
    TrackSource.CAMERA,
    TrackSource.MICROPHONE,
    TrackSource.SCREEN_SHARE,
    TrackSource.SCREEN_SHARE_AUDIO,
  ];
}

export function getStudentMicOnlySources() {
  return [TrackSource.MICROPHONE];
}

export async function createRoom(roomName) {
  if (clientOverride?.createRoom) {
    return clientOverride.createRoom(roomName);
  }
  const client = getRoomClient();
  try {
    await client.createRoom({
      name: roomName,
      emptyTimeout: 15 * 60, // 15 minutes
      maxParticipants: 100,
    });
  } catch (err) {
    // Ignore "already exists" errors on idempotent restart/join
    if (/already exists/i.test(String(err?.message || ''))) return;
    throw mapLiveKitError(err, 'Could not create live class room.');
  }
}

export async function deleteRoom(roomName) {
  if (!roomName) return;
  if (clientOverride?.deleteRoom) {
    return clientOverride.deleteRoom(roomName);
  }
  try {
    const client = getRoomClient();
    await client.deleteRoom(roomName);
  } catch {
    // Best-effort during End Class / auto-end so DB state never gets stuck.
  }
}

export async function listParticipants(roomName) {
  if (!roomName) return [];
  if (clientOverride?.listParticipants) {
    return clientOverride.listParticipants(roomName);
  }
  const client = getRoomClient();
  try {
    const rooms = await client.listRooms([roomName]);
    if (!rooms.length) return [];
    const list = await client.listParticipants(roomName);
    return list || [];
  } catch (err) {
    throw mapLiveKitError(err, 'Could not reach live class room.');
  }
}

export async function updateParticipantMicPermission(roomName, identity, allowMic) {
  if (clientOverride?.updateParticipantMicPermission) {
    return clientOverride.updateParticipantMicPermission(roomName, identity, allowMic);
  }
  const client = getRoomClient();
  try {
    await client.updateParticipant(roomName, identity, {
      permission: {
        canSubscribe: true,
        canPublish: Boolean(allowMic),
        canPublishData: false,
        canPublishSources: allowMic ? [TrackSource.MICROPHONE] : [],
      },
    });
    if (!allowMic) {
      // Immediately mute any published mic tracks
      const participants = await client.listParticipants(roomName).catch(() => []);
      const target = participants.find((p) => p.identity === identity);
      for (const track of target?.tracks || []) {
        const isAudio =
          track.type === 0 || track.type === 'AUDIO' || track.source === TrackSource.MICROPHONE;
        if (isAudio && track.sid && !track.muted) {
          await client.mutePublishedTrack(roomName, identity, track.sid, true).catch(() => {});
        }
      }
    }
  } catch (err) {
    throw mapLiveKitError(err, 'Could not update participant microphone permission.');
  }
}

export async function removeParticipant(roomName, identity) {
  if (clientOverride?.removeParticipant) {
    return clientOverride.removeParticipant(roomName, identity);
  }
  try {
    const client = getRoomClient();
    await client.removeParticipant(roomName, identity);
  } catch {
    // Participant may already have disconnected.
  }
}

export function buildParticipantIdentity(role, userId) {
  return `${role}_${String(userId)}`;
}

export function parseUserIdFromIdentity(identity) {
  const parts = String(identity || '').split('_');
  if (parts.length < 2) return null;
  const userId = parts.slice(1).join('_');
  return /^[0-9a-fA-F]{24}$/.test(userId) ? userId : null;
}
