import mongoose from 'mongoose';
import { Bookmark } from '../models/Bookmark.js';
import { Lecture } from '../models/Lecture.js';
import { AppError } from '../middlewares/errorHandler.js';
import { parseYouTubeId } from '../utils/youtube.js';

/**
 * Lists ONLY the authenticated user's private bookmarks.
 * For video bookmarks, checks whether `bookmark.youtubeId` still matches any part
 * in `lecture.recordingParts` (safe across reordering; marks replaced/removed as `available: false`).
 */
export async function listBookmarks({ actor, query = {} }) {
  const filter = { userId: actor._id };
  if (query.kind) filter.kind = query.kind;
  if (query.refId) filter.refId = new mongoose.Types.ObjectId(query.refId);

  const items = await Bookmark.find(filter).sort({ positionSec: 1, createdAt: -1 }).lean();
  const videoRefIds = [
    ...new Set(items.filter((b) => b.kind === 'video').map((b) => String(b.refId))),
  ];

  const lectures = videoRefIds.length
    ? await Lecture.find({ _id: { $in: videoRefIds } })
        .select('_id title recordingParts hidden')
        .lean()
    : [];
  const lecMap = new Map(lectures.map((l) => [String(l._id), l]));

  return items.map((b) => {
    const out = {
      id: String(b._id),
      kind: b.kind,
      refId: String(b.refId),
      youtubeId: b.youtubeId || '',
      positionSec: b.positionSec || 0,
      note: b.note || '',
      createdAt: b.createdAt,
      available: true,
      partTitle: '',
    };
    if (b.kind === 'video') {
      const lec = lecMap.get(String(b.refId));
      if (!lec || lec.hidden) {
        out.available = false;
      } else if (b.youtubeId) {
        const part = (lec.recordingParts || []).find((p) => p.youtubeId === b.youtubeId);
        if (!part) {
          out.available = false;
        } else {
          out.available = true;
          out.partTitle = part.title || '';
        }
      }
    }
    return out;
  });
}

export async function createBookmark({ actor, data }) {
  if (actor.role === 'parent') {
    throw new AppError('Parents cannot create video bookmarks.', {
      statusCode: 403,
      code: 'FORBIDDEN',
    });
  }

  let youtubeId = '';
  if (data.kind === 'video') {
    const parsed = parseYouTubeId(data.youtubeId);
    if (!parsed) {
      throw new AppError('Valid youtubeId is required for video bookmarks.', {
        statusCode: 400,
        code: 'INVALID_YOUTUBE_URL',
      });
    }
    youtubeId = parsed;
    const lec = await Lecture.findById(data.refId).select('_id recordingParts hidden').lean();
    if (!lec || lec.hidden) {
      throw new AppError('Recording not found.', { statusCode: 404, code: 'NOT_FOUND' });
    }
    if (!(lec.recordingParts || []).some((p) => p.youtubeId === youtubeId)) {
      throw new AppError('Selected video part no longer exists on this class.', {
        statusCode: 400,
        code: 'VIDEO_PART_NOT_FOUND',
      });
    }
  }

  const posSec = Math.max(0, Math.floor(Number(data.positionSec || 0)));
  try {
    const created = await Bookmark.create({
      userId: actor._id,
      kind: data.kind,
      refId: data.refId,
      youtubeId,
      positionSec: posSec,
      note: String(data.note || '').trim().slice(0, 500),
    });
    return {
      id: String(created._id),
      kind: created.kind,
      refId: String(created.refId),
      youtubeId: created.youtubeId,
      positionSec: created.positionSec,
      note: created.note,
      available: true,
      createdAt: created.createdAt,
    };
  } catch (err) {
    if (err?.code === 11000) {
      throw new AppError('You already saved a bookmark at this exact timestamp.', {
        statusCode: 409,
        code: 'DUPLICATE_BOOKMARK',
      });
    }
    throw err;
  }
}

export async function deleteBookmark({ actor, bookmarkId }) {
  const deleted = await Bookmark.findOneAndDelete({
    _id: bookmarkId,
    userId: actor._id, // Strict ownership — never delete another user's bookmark!
  }).lean();
  if (!deleted) {
    throw new AppError('Bookmark not found.', { statusCode: 404, code: 'NOT_FOUND' });
  }
  return { id: String(deleted._id), deleted: true };
}
