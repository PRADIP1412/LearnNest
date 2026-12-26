const YOUTUBE_ID_RE = /^[A-Za-z0-9_-]{11}$/;

/**
 * Strictly extracts an 11-character YouTube video ID from accepted YouTube URLs
 * or returns null for invalid/non-YouTube URLs (prevents arbitrary iframe embeds).
 */
export function parseYouTubeId(input) {
  const raw = String(input || '').trim();
  if (!raw) return null;
  if (YOUTUBE_ID_RE.test(raw)) return raw;

  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return null;
  }

  const host = parsed.hostname.toLowerCase().replace(/^www\./, '').replace(/^m\./, '');
  let id = null;

  if (host === 'youtu.be') {
    const seg = parsed.pathname.split('/').filter(Boolean)[0];
    id = seg || null;
  } else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    if (parsed.pathname === '/watch') {
      id = parsed.searchParams.get('v');
    } else {
      const parts = parsed.pathname.split('/').filter(Boolean);
      if (parts.length >= 2 && ['embed', 'live', 'shorts', 'v'].includes(parts[0])) {
        id = parts[1];
      }
    }
  } else {
    return null;
  }

  return id && YOUTUBE_ID_RE.test(id) ? id : null;
}

export function buildYouTubeEmbedUrl(youtubeId) {
  if (!YOUTUBE_ID_RE.test(String(youtubeId || ''))) return '';
  return `https://www.youtube-nocookie.com/embed/${youtubeId}?rel=0&modestbranding=1`;
}
