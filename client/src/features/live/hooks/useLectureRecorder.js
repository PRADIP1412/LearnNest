import { useCallback, useEffect, useRef, useState } from 'react';
import { Track } from 'livekit-client';
import { setRecordingStateApi } from '../api/useLiveClass.js';
import {
  appendRecordingChunk,
  buildRecordingFilename,
  createRecordingPartMeta,
  deleteRecordingPartForOwner,
  estimateStorageStatus,
  finalizeRecordingPart,
  getRecordingBlobForOwner,
  isRecordingStorageSupported,
  listRecordingPartsForOwner,
  triggerBlobDownload,
} from '../utils/recordingStore.js';

function getTabDeviceId() {
  const key = 'learnnest_rec_device_id';
  let id = sessionStorage.getItem(key);
  if (!id) {
    id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    sessionStorage.setItem(key, id);
  }
  return id;
}

function pickMimeType() {
  const list = [
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm;codecs=h264,opus',
    'video/webm',
  ];
  for (const m of list) {
    if (typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(m)) return m;
  }
  return '';
}

function getLiveLocalTrack(room, source) {
  const pub = room?.localParticipant?.getTrackPublication(source);
  const track = pub?.track?.mediaStreamTrack;
  return track && track.readyState === 'live' ? track : null;
}

/**
 * Browser-based teacher lecture recorder with:
 * - Screen share preferred, falls back to camera if no screen shared (never re-requests devices!).
 * - Mixes teacher mic + optional screen audio + ANY granted student mic tracks via Web Audio API.
 * - Changing video source (screen <-> camera) stops current part and starts a new part automatically.
 * - Streams chunks to IndexedDB keyed strictly by `ownerUserId` (survives logout & crash/refresh).
 * - Atomic single-recorder lock on the server (`409 RECORDING_ALREADY_ACTIVE`).
 * - Graceful failure if unsupported or storage full (keeps live class running!).
 */
export function useLectureRecorder({
  lectureId,
  ownerUserId,
  batchName,
  subjectName,
  date,
  roomRef,
}) {
  const [supported] = useState(() => isRecordingStorageSupported());
  const [isRecording, setIsRecording] = useState(false);
  const [activeSource, setActiveSource] = useState(null); // 'screen' | 'camera' | null
  const [savedParts, setSavedParts] = useState([]);
  const [storageWarning, setStorageWarning] = useState('');
  const [recorderError, setRecorderError] = useState('');

  const recorderRef = useRef(null);
  const audioCtxRef = useRef(null);
  const audioDestRef = useRef(null);
  const connectedAudioTrackIdsRef = useRef(new Set());
  const activePartIdRef = useRef(null);
  const partStartMsRef = useRef(0);
  const chunkSeqRef = useRef(0);
  const pendingWritesRef = useRef([]);
  const isStoppingRef = useRef(false);
  const lockHeldRef = useRef(false);
  const deviceIdRef = useRef(getTabDeviceId());
  const videoEndedHandlerRef = useRef(null);
  const videoTrackRef = useRef(null);

  const refreshSavedParts = useCallback(async () => {
    if (!ownerUserId || !lectureId) return [];
    try {
      const list = await listRecordingPartsForOwner(ownerUserId, lectureId);
      setSavedParts(list);
      return list;
    } catch {
      return [];
    }
  }, [ownerUserId, lectureId]);

  useEffect(() => {
    refreshSavedParts();
  }, [refreshSavedParts]);

  // Attach any newly published granted student mic tracks to the active recording mix.
  const attachRemoteAudioTrack = useCallback((mediaStreamTrack) => {
    const ctx = audioCtxRef.current;
    const dest = audioDestRef.current;
    if (!ctx || !dest || !mediaStreamTrack || mediaStreamTrack.readyState !== 'live') return;
    if (connectedAudioTrackIdsRef.current.has(mediaStreamTrack.id)) return;
    try {
      ctx.createMediaStreamSource(new MediaStream([mediaStreamTrack])).connect(dest);
      connectedAudioTrackIdsRef.current.add(mediaStreamTrack.id);
    } catch {
      // Keep recording running even if one student track fails to attach.
    }
  }, []);

  const stopRecording = useCallback(
    async ({ releaseLock = true } = {}) => {
      if (isStoppingRef.current) return { ok: true, warning: '' };
      const recorder = recorderRef.current;
      const partId = activePartIdRef.current;

      if (!recorder && !lockHeldRef.current) {
        return { ok: true, warning: '' };
      }

      isStoppingRef.current = true;
      let saveWarning = '';

      try {
        if (videoTrackRef.current && videoEndedHandlerRef.current) {
          videoTrackRef.current.removeEventListener('ended', videoEndedHandlerRef.current);
          videoTrackRef.current = null;
          videoEndedHandlerRef.current = null;
        }

        if (recorder && recorder.state !== 'inactive') {
          await new Promise((resolve) => {
            const origStop = recorder.onstop;
            recorder.onstop = async (ev) => {
              if (origStop) await origStop(ev);
              resolve();
            };
            try {
              recorder.stop();
            } catch {
              resolve();
            }
          });
        }

        // Wait for all queued IndexedDB chunk writes to flush!
        const results = await Promise.allSettled(pendingWritesRef.current);
        pendingWritesRef.current = [];
        const failedWrite = results.find((r) => r.status === 'rejected');
        if (failedWrite) {
          saveWarning = 'Some recording chunks could not be saved locally (storage may be full).';
          setRecorderError(saveWarning);
        }

        if (partId) {
          const durSec = partStartMsRef.current
            ? Math.max(0, (Date.now() - partStartMsRef.current) / 1000)
            : 0;
          await finalizeRecordingPart({
            partId,
            durationSec: durSec,
            mimeType: recorder?.mimeType || 'video/webm',
          }).catch(() => {
            saveWarning = saveWarning || 'Recording finished, but final save check failed.';
          });
        }
      } finally {
        audioCtxRef.current?.close().catch(() => {});
        audioCtxRef.current = null;
        audioDestRef.current = null;
        connectedAudioTrackIdsRef.current.clear();
        recorderRef.current = null;
        activePartIdRef.current = null;
        setIsRecording(false);
        setActiveSource(null);
        isStoppingRef.current = false;

        if (releaseLock && lockHeldRef.current) {
          lockHeldRef.current = false;
          await setRecordingStateApi(lectureId, {
            active: false,
            deviceId: deviceIdRef.current,
          }).catch(() => {});
        }
        await refreshSavedParts();
      }

      return { ok: !saveWarning, warning: saveWarning };
    },
    [lectureId, refreshSavedParts]
  );

  const startRecording = useCallback(async () => {
    setRecorderError('');
    setStorageWarning('');

    if (!supported) {
      setRecorderError(
        'Recording is not supported in this browser. Your live class will continue normally.'
      );
      return false;
    }

    const room = roomRef.current;
    if (!room) {
      setRecorderError('Connect to the live class before recording.');
      return false;
    }

    // Prefer screen share, fall back to camera — NEVER re-request devices!
    const screenTrack = getLiveLocalTrack(room, Track.Source.ScreenShare);
    const camTrack = getLiveLocalTrack(room, Track.Source.Camera);
    const videoTrack = screenTrack || camTrack;
    const sourceKind = screenTrack ? 'screen' : camTrack ? 'camera' : null;

    if (!videoTrack || !sourceKind) {
      setRecorderError(
        'Turn on Screen Share or Camera first to start recording. Your live class continues normally.'
      );
      return false;
    }

    // Storage estimate check (warn when low, refuse only if critically 0).
    const storage = await estimateStorageStatus();
    if (storage.supported && storage.freeMB !== null && storage.freeMB < 10) {
      setRecorderError(
        `Browser storage is full (${storage.freeMB} MB free). Free space to record — your live class continues normally.`
      );
      return false;
    }
    if (storage.low) {
      setStorageWarning(
        `Low browser storage (${storage.freeMB} MB free). Download older recordings to free space.`
      );
    }

    // Acquire atomic single-recorder lock on the server (409 if another tab/device records!).
    try {
      await setRecordingStateApi(lectureId, {
        active: true,
        deviceId: deviceIdRef.current,
      });
      lockHeldRef.current = true;
    } catch (err) {
      const msg = err?.message || 'Another tab or device is already recording this class.';
      setRecorderError(msg);
      return false;
    }

    try {
      const existing = await listRecordingPartsForOwner(ownerUserId, lectureId);
      const partNumber = existing.length + 1;
      const partId = `${lectureId}_p${partNumber}_${Date.now().toString(36)}`;
      const filename = buildRecordingFilename({ batchName, subjectName, date, partNumber });
      const mimeType = pickMimeType();

      await createRecordingPartMeta({
        partId,
        lectureId: String(lectureId),
        ownerUserId: String(ownerUserId),
        partNumber,
        filename,
        sourceKind,
        mimeType: mimeType || 'video/webm',
      });

      const audioCtx = new AudioContext();
      if (audioCtx.state === 'suspended') await audioCtx.resume();
      const dest = audioCtx.createMediaStreamDestination();
      audioCtxRef.current = audioCtx;
      audioDestRef.current = dest;
      connectedAudioTrackIdsRef.current.clear();

      // Mix teacher mic + screen audio + any currently subscribed remote student mic tracks!
      const micTrack = getLiveLocalTrack(room, Track.Source.Microphone);
      const screenAudio = getLiveLocalTrack(room, Track.Source.ScreenShareAudio);
      if (micTrack) attachRemoteAudioTrack(micTrack);
      if (screenAudio) attachRemoteAudioTrack(screenAudio);

      for (const rp of room.remoteParticipants.values()) {
        for (const pub of rp.trackPublications.values()) {
          if (pub.track?.kind === Track.Kind.Audio && pub.track.mediaStreamTrack) {
            attachRemoteAudioTrack(pub.track.mediaStreamTrack);
          }
        }
      }

      const mixedTracks = [videoTrack];
      if (connectedAudioTrackIdsRef.current.size > 0) {
        mixedTracks.push(...dest.stream.getAudioTracks());
      }
      const mixedStream = new MediaStream(mixedTracks);

      const recorder = new MediaRecorder(mixedStream, {
        ...(mimeType ? { mimeType } : {}),
        videoBitsPerSecond: 600_000,
        audioBitsPerSecond: 64_000,
      });

      activePartIdRef.current = partId;
      partStartMsRef.current = Date.now();
      chunkSeqRef.current = 0;
      pendingWritesRef.current = [];

      recorder.ondataavailable = (ev) => {
        if (!ev.data || ev.data.size === 0) return;
        const seq = chunkSeqRef.current++;
        const elapsedSec = (Date.now() - partStartMsRef.current) / 1000;
        const p = appendRecordingChunk({ partId, blob: ev.data, seq, elapsedSec }).catch((err) => {
          const isQuota =
            err?.name === 'QuotaExceededError' || /quota/i.test(String(err?.message || ''));
          setRecorderError(
            isQuota
              ? 'Browser storage is full — recording stopped. Live class continues normally.'
              : 'Could not write recording chunk locally. Live class continues normally.'
          );
          if (recorder.state !== 'inactive') {
            try {
              recorder.stop();
            } catch {
              // ignore
            }
          }
          throw err;
        });
        pendingWritesRef.current.push(p);
      };

      const onEnded = () => {
        stopRecording();
      };
      videoTrack.addEventListener('ended', onEnded);
      videoTrackRef.current = videoTrack;
      videoEndedHandlerRef.current = onEnded;

      recorderRef.current = recorder;
      recorder.start(2000);
      setIsRecording(true);
      setActiveSource(sourceKind);
      await refreshSavedParts();
      return true;
    } catch (err) {
      audioCtxRef.current?.close().catch(() => {});
      audioCtxRef.current = null;
      audioDestRef.current = null;
      if (lockHeldRef.current) {
        lockHeldRef.current = false;
        await setRecordingStateApi(lectureId, {
          active: false,
          deviceId: deviceIdRef.current,
        }).catch(() => {});
      }
      setRecorderError(
        `Could not start recording (${err?.message || 'unsupported'}). Live class continues normally.`
      );
      return false;
    }
  }, [
    supported,
    roomRef,
    lectureId,
    ownerUserId,
    batchName,
    subjectName,
    date,
    attachRemoteAudioTrack,
    stopRecording,
    refreshSavedParts,
  ]);

  // Changing video source while recording stops the current part and starts a new part!
  const handleSourceChanged = useCallback(async () => {
    if (!isRecording || !roomRef.current) return;
    const screenTrack = getLiveLocalTrack(roomRef.current, Track.Source.ScreenShare);
    const camTrack = getLiveLocalTrack(roomRef.current, Track.Source.Camera);
    const nextSource = screenTrack ? 'screen' : camTrack ? 'camera' : null;
    if (nextSource === activeSource) return;
    await stopRecording();
    if (nextSource) {
      await startRecording();
    }
  }, [isRecording, activeSource, roomRef, stopRecording, startRecording]);

  const downloadPart = useCallback(
    async (partId) => {
      try {
        const { meta, blob } = await getRecordingBlobForOwner(ownerUserId, partId);
        triggerBlobDownload(blob, meta.filename || `recording-${partId}.webm`);
        return true;
      } catch (err) {
        setRecorderError(err?.message || 'Could not download recording.');
        return false;
      }
    },
    [ownerUserId]
  );

  const deletePart = useCallback(
    async (partId) => {
      await deleteRecordingPartForOwner(ownerUserId, partId);
      await refreshSavedParts();
    },
    [ownerUserId, refreshSavedParts]
  );

  return {
    supported,
    isRecording,
    activeSource,
    savedParts,
    storageWarning,
    recorderError,
    setRecorderError,
    startRecording,
    stopRecording,
    attachRemoteAudioTrack,
    handleSourceChanged,
    downloadPart,
    deletePart,
    refreshSavedParts,
  };
}
