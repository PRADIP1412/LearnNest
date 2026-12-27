import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeft,
  Bookmark,
  CheckCircle2,
  Maximize2,
  Minimize2,
  Trash2,
} from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  Input,
  Skeleton,
  useToast,
} from '../../../components/ui/index.js';
import { useAuth } from '../../auth/api/AuthContext.jsx';
import { getStoredToken } from '../../auth/api/authStorage.js';
import { useRecordingLinks } from '../api/useLiveClass.js';
import {
  reportBrokenRecordingApi,
  saveWatchProgressApi,
  useCreateBookmark,
  useDeleteBookmark,
  useVideoBookmarks,
  useWatchProgress,
} from '../api/useRecordingsAndPolls.js';

const SPEEDS = [0.75, 1, 1.25, 1.5, 2];

function fmtTime(sec) {
  const s = Math.max(0, Math.floor(sec || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
  return `${m}:${String(r).padStart(2, '0')}`;
}

function loadYouTubeApi() {
  if (window.YT?.Player) return Promise.resolve(window.YT);
  return new Promise((resolve) => {
    const existing = document.getElementById('yt-iframe-api');
    const prevReady = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      prevReady?.();
      resolve(window.YT);
    };
    if (!existing) {
      const s = document.createElement('script');
      s.id = 'yt-iframe-api';
      s.src = 'https://www.youtube.com/iframe_api';
      document.head.appendChild(s);
    }
  });
}

const WATERMARK_POSITIONS = [
  'top-4 left-4',
  'top-4 right-4',
  'bottom-14 left-4',
  'bottom-14 right-4',
];

export default function WatchRecordingPage() {
  const { id: lectureId } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const { toast } = useToast();

  const isStudent = user?.role === 'student';
  const linksQuery = useRecordingLinks(lectureId);
  const progressQuery = useWatchProgress(lectureId, { enabled: user?.role !== 'parent' });
  const bookmarksQuery = useVideoBookmarks(lectureId, { enabled: user?.role !== 'parent' });
  const createBm = useCreateBookmark(lectureId);
  const deleteBm = useDeleteBookmark(lectureId);

  const [partIdx, setPartIdx] = useState(0);
  const [speed, setSpeed] = useState(1);
  const [videoError, setVideoError] = useState('');
  const [reported, setReported] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [wmCorner, setWmCorner] = useState(0);
  const [bmNote, setBmNote] = useState('');
  const [currentTimeSec, setCurrentTimeSec] = useState(0);

  const shellRef = useRef(null);
  const playerMountRef = useRef(null);
  const playerRef = useRef(null);
  const pendingRangesRef = useRef([]);
  const lastSampleRef = useRef(null); // { time, wallMs }
  const speedRef = useRef(1);
  speedRef.current = speed;

  const parts = linksQuery.data?.parts || [];
  const activePart = parts[partIdx] || parts[0] || null;
  const partProgMap = new Map((progressQuery.data?.parts || []).map((p) => [p.youtubeId, p]));

  // Subtle watermark shift every 30s so it's always visible without blocking one corner.
  useEffect(() => {
    const id = setInterval(() => setWmCorner((c) => (c + 1) % WATERMARK_POSITIONS.length), 30000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    const onFs = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFs);
    return () => document.removeEventListener('fullscreenchange', onFs);
  }, []);

  const flushProgress = useCallback(async () => {
    if (!isStudent || !getStoredToken() || !activePart?.youtubeId || !playerRef.current) return;
    const ranges = pendingRangesRef.current;
    const pos = Math.floor(playerRef.current.getCurrentTime?.() || 0);
    const dur = Math.floor(playerRef.current.getDuration?.() || 0);
    if (!dur && ranges.length === 0) return;
    pendingRangesRef.current = [];
    try {
      await saveWatchProgressApi(lectureId, {
        youtubeId: activePart.youtubeId,
        positionSec: pos,
        durationSec: dur,
        watchedRanges: ranges,
      });
    } catch {
      // Restore unsent ranges on temporary failure so they merge on next save.
      pendingRangesRef.current = [...ranges, ...pendingRangesRef.current].slice(0, 200);
    }
  }, [isStudent, activePart?.youtubeId, lectureId]);

  // Flush on tab hide / leaving page.
  useEffect(() => {
    const onVis = () => {
      if (document.hidden) flushProgress();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      flushProgress();
    };
  }, [flushProgress]);

  // Initialize YouTube IFrame Player API cleanly per part (fs=0 so custom fullscreen keeps watermark!)
  useEffect(() => {
    if (!activePart?.youtubeId || !playerMountRef.current) return undefined;
    let cancelled = false;
    let tickId = null;
    let saveId = null;
    setVideoError('');
    setReported(false);
    pendingRangesRef.current = [];
    lastSampleRef.current = null;

    const resumeSec = partProgMap.get(activePart.youtubeId)?.positionSec || 0;

    loadYouTubeApi().then((YT) => {
      if (cancelled || !playerMountRef.current) return;
      playerRef.current?.destroy?.();
      playerRef.current = new YT.Player(playerMountRef.current, {
        videoId: activePart.youtubeId,
        playerVars: {
          rel: 0,
          modestbranding: 1,
          fs: 0, // Disable native YouTube fullscreen so our wrapper keeps the watermark visible!
          start: resumeSec > 3 ? Math.floor(resumeSec) : 0,
        },
        events: {
          onReady: (ev) => {
            ev.target.setPlaybackRate?.(speedRef.current);
          },
          onError: (ev) => {
            // 2 invalid, 5 HTML5, 100 removed/private, 101/150 embedding disabled
            if ([2, 5, 100, 101, 150].includes(ev.data)) {
              setVideoError('This video is unavailable or cannot be embedded here.');
            }
          },
          onStateChange: (ev) => {
            const st = ev.data;
            if (st === YT.PlayerState.PLAYING) {
              lastSampleRef.current = {
                time: ev.target.getCurrentTime?.() || 0,
                wallMs: Date.now(),
              };
            } else {
              lastSampleRef.current = null;
              if (st === YT.PlayerState.PAUSED || st === YT.PlayerState.ENDED) {
                flushProgress();
              }
            }
          },
        },
      });

      // Sample played ranges every 2s — ignore seek/skip jumps (> 2.5 * rate * elapsedSec)!
      tickId = setInterval(() => {
        const p = playerRef.current;
        if (!p || typeof p.getPlayerState !== 'function') return;
        const cur = Number(p.getCurrentTime?.() || 0);
        setCurrentTimeSec(cur);
        if (p.getPlayerState() === YT.PlayerState.PLAYING) {
          const nowMs = Date.now();
          const prev = lastSampleRef.current;
          if (prev) {
            const dtWall = (nowMs - prev.wallMs) / 1000;
            const dtVid = cur - prev.time;
            const maxAllowed = Math.max(3, dtWall * speedRef.current * 2.5);
            if (dtVid > 0.2 && dtVid <= maxAllowed) {
              pendingRangesRef.current.push([prev.time, cur]);
            }
          }
          lastSampleRef.current = { time: cur, wallMs: nowMs };
        }
      }, 2000);

      // Save periodically every 15s while playing.
      saveId = setInterval(() => {
        if (pendingRangesRef.current.length > 0) flushProgress();
      }, 15000);
    });

    return () => {
      cancelled = true;
      clearInterval(tickId);
      clearInterval(saveId);
      flushProgress();
      playerRef.current?.destroy?.();
      playerRef.current = null;
    };
  }, [activePart?.youtubeId]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleSpeed = (val) => {
    setSpeed(val);
    playerRef.current?.setPlaybackRate?.(val);
  };

  const toggleFullscreen = async () => {
    if (!shellRef.current) return;
    if (document.fullscreenElement) {
      await document.exitFullscreen().catch(() => {});
    } else {
      await shellRef.current.requestFullscreen().catch(() => {});
    }
  };

  const handleReportBroken = async () => {
    try {
      await reportBrokenRecordingApi(lectureId, { youtubeId: activePart?.youtubeId });
      setReported(true);
      toast({ tone: 'success', title: 'Reported to teacher', message: 'Your teacher has been notified.' });
    } catch (err) {
      toast({ tone: 'error', title: 'Could not send report', message: err?.message });
    }
  };

  const handleAddBookmark = async (e) => {
    e.preventDefault();
    if (!activePart?.youtubeId) return;
    const pos = Math.floor(playerRef.current?.getCurrentTime?.() || currentTimeSec || 0);
    try {
      await createBm.mutateAsync({
        kind: 'video',
        refId: lectureId,
        youtubeId: activePart.youtubeId,
        positionSec: pos,
        note: bmNote.trim(),
      });
      setBmNote('');
      toast({ tone: 'success', title: 'Bookmark saved', message: `Saved at ${fmtTime(pos)}.` });
    } catch (err) {
      toast({ tone: 'error', title: 'Could not save bookmark', message: err?.message });
    }
  };

  const handleJumpBookmark = (bm) => {
    if (!bm.available) return;
    const targetIdx = parts.findIndex((p) => p.youtubeId === bm.youtubeId);
    if (targetIdx >= 0 && targetIdx !== partIdx) {
      setPartIdx(targetIdx);
      setTimeout(() => playerRef.current?.seekTo?.(bm.positionSec, true), 1200);
    } else {
      playerRef.current?.seekTo?.(bm.positionSec, true);
    }
  };

  if (linksQuery.isPending) {
    return (
      <div className="mx-auto max-w-5xl space-y-4 p-4">
        <Skeleton className="h-8 w-64" />
        <Skeleton className="aspect-video w-full rounded-card" />
      </div>
    );
  }
  if (linksQuery.isError) {
    return <ErrorState message={linksQuery.error?.message} onRetry={() => linksQuery.refetch()} />;
  }

  const data = linksQuery.data;
  const watermarkText = `${user?.name || ''}${user?.studentProfile?.admissionNo ? ` · ${user.studentProfile.admissionNo}` : ''}`;

  return (
    <div className="mx-auto max-w-5xl space-y-4 min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Button size="sm" variant="ghost" onClick={() => navigate(-1)}>
            <ArrowLeft className="h-4 w-4" /> Back
          </Button>
          <div className="min-w-0">
            <h1 className="truncate font-heading text-lg font-semibold text-text">{data.title}</h1>
            <p className="text-xs text-muted">
              {data.subjectName} · {data.batchName} · {data.date}
            </p>
          </div>
        </div>
        {isStudent && data.subjectId && (
          <Button
            size="sm"
            variant="secondary"
            onClick={() =>
              navigate(
                `/student/doubts?ask=1&subjectId=${encodeURIComponent(data.subjectId)}&title=${encodeURIComponent(`Doubt: ${data.title}`)}&sourceKind=recording&sourceRefId=${encodeURIComponent(lectureId)}&sourceLabel=${encodeURIComponent(data.title)}`
              )
            }
          >
            Ask about this
          </Button>
        )}
        {(data.batchArchived || data.subjectArchived) && <Badge variant="neutral">Archived</Badge>}
      </div>

      {!activePart ? (
        <EmptyState
          icon={AlertTriangle}
          title="Recording not available yet"
          description="Your teacher has not added recording links for this class."
        />
      ) : (
        <div className="space-y-3">
          {/* Custom fullscreen container keeps watermark visible in full screen! */}
          <div
            ref={shellRef}
            className="relative aspect-video w-full overflow-hidden rounded-card border border-border bg-bg"
          >
            {videoError ? (
              <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
                <AlertTriangle className="h-8 w-8 text-accent" />
                <p className="font-semibold text-text">{videoError}</p>
                <Button size="sm" disabled={reported} onClick={handleReportBroken}>
                  {reported ? 'Reported to Teacher' : 'Report to Teacher'}
                </Button>
              </div>
            ) : (
              <div ref={playerMountRef} className="h-full w-full" />
            )}

            {/* Non-interactive student watermark (name + student ID) */}
            {isStudent && watermarkText && !videoError && (
              <div
                aria-hidden="true"
                className={`pointer-events-none select-none absolute ${WATERMARK_POSITIONS[wmCorner]} z-20 rounded-input bg-bg/55 px-2 py-1 text-xs font-medium text-text/60`}
              >
                {watermarkText}
              </div>
            )}
          </div>

          {/* Controls: Speed + Custom Fullscreen + Part Progress */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-card border border-border bg-surface p-3">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-xs font-medium text-muted mr-1">Speed:</span>
              {SPEEDS.map((s) => (
                <Button
                  key={s}
                  size="sm"
                  variant={speed === s ? 'primary' : 'outline'}
                  onClick={() => handleSpeed(s)}
                >
                  {s}×
                </Button>
              ))}
            </div>
            <div className="flex items-center gap-2">
              {isStudent && partProgMap.get(activePart.youtubeId) && (
                <Badge variant={partProgMap.get(activePart.youtubeId).completed ? 'success' : 'neutral'}>
                  {partProgMap.get(activePart.youtubeId).watchedPercent}% watched
                </Badge>
              )}
              <Button size="sm" variant="outline" onClick={toggleFullscreen}>
                {isFullscreen ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
                {isFullscreen ? 'Exit' : 'Fullscreen'}
              </Button>
            </div>
          </div>

          {/* Parts switcher */}
          {parts.length > 1 && (
            <div className="flex flex-wrap gap-2">
              {parts.map((p, idx) => {
                const done = partProgMap.get(p.youtubeId)?.completed;
                return (
                  <Button
                    key={p.youtubeId}
                    size="sm"
                    variant={idx === partIdx ? 'primary' : 'outline'}
                    onClick={() => setPartIdx(idx)}
                  >
                    {done && <CheckCircle2 className="h-3.5 w-3.5" />}
                    {p.title}
                  </Button>
                );
              })}
            </div>
          )}

          {/* Private Bookmarks */}
          <Card title="My Bookmarks" description="Private timestamps saved to jump back quickly.">
            <form onSubmit={handleAddBookmark} className="mb-3 flex flex-wrap gap-2">
              <div className="min-w-[180px] flex-1">
                <Input
                  placeholder={`Note at ${fmtTime(currentTimeSec)}...`}
                  value={bmNote}
                  onChange={(e) => setBmNote(e.target.value)}
                />
              </div>
              <Button type="submit" size="sm" loading={createBm.isPending} disabled={!activePart}>
                <Bookmark className="h-4 w-4" /> Save at {fmtTime(currentTimeSec)}
              </Button>
            </form>

            {(bookmarksQuery.data || []).length === 0 ? (
              <p className="text-xs text-muted">No bookmarks yet.</p>
            ) : (
              <ul className="space-y-2 text-sm">
                {(bookmarksQuery.data || []).map((bm) => (
                  <li
                    key={bm.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-input border border-border bg-bg p-2.5"
                  >
                    <div className="min-w-0">
                      <button
                        type="button"
                        disabled={!bm.available}
                        onClick={() => handleJumpBookmark(bm)}
                        className="font-semibold text-primary hover:underline disabled:text-muted disabled:no-underline cursor-pointer"
                      >
                        {fmtTime(bm.positionSec)} {bm.partTitle ? `· ${bm.partTitle}` : ''}
                      </button>
                      {!bm.available && (
                        <Badge variant="danger" className="ml-2">
                          Unavailable (video replaced)
                        </Badge>
                      )}
                      {bm.note && <p className="text-xs text-muted">{bm.note}</p>}
                    </div>
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label="Delete bookmark"
                      onClick={() => deleteBm.mutate(bm.id)}
                    >
                      <Trash2 className="h-4 w-4 text-danger" />
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      )}
    </div>
  );
}
