import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { DisconnectReason, Room, RoomEvent, Track } from 'livekit-client';
import {
  Camera,
  CameraOff,
  CircleDot,
  Download,
  Hand,
  Link2,
  LogOut,
  MessageSquare,
  MessageSquareOff,
  Mic,
  MicOff,
  Monitor,
  MonitorOff,
  Send,
  Square,
  Trash2,
  UserX,
  VolumeX,
  Youtube,
} from 'lucide-react';
import { useAuth } from '../../auth/api/AuthContext.jsx';
import { connectSocket } from '../../../lib/socket.js';
import { Button } from '../../../components/ui/Button.jsx';
import { Badge } from '../../../components/ui/Badge.jsx';
import { Card } from '../../../components/ui/Card.jsx';
import { Input } from '../../../components/ui/Input.jsx';
import { Modal } from '../../../components/ui/Modal.jsx';
import { Skeleton } from '../../../components/ui/Skeleton.jsx';
import {
  deleteChatMessageRest,
  fetchConversationMessages,
  muteAllApi,
  removeParticipantApi,
  sendChatMessageRest,
  setHandApi,
  setParticipantMicApi,
  switchYouTubeApi,
  toggleChatApi,
  useEndLiveClass,
  useJoinLiveClass,
  useLiveState,
  useStartLiveClass,
} from '../api/useLiveClass.js';
import { useLectureRecorder } from '../hooks/useLectureRecorder.js';
import { RecordingLinksModal } from '../components/RecordingLinksModal.jsx';
import { SavedRecordingsCard } from '../components/SavedRecordingsCard.jsx';
import { LivePollsPanel } from '../components/LivePollsPanel.jsx';

function formatMediaError(err, kind) {
  const name = err?.name || '';
  const msg = String(err?.message || '');
  if (name === 'NotReadableError' || /could not start video source/i.test(msg)) {
    return `${kind} is busy or unavailable (another app may be using it). ${
      kind === 'Camera' ? 'Class continues normally with screen share and mic.' : 'Check your device and retry.'
    }`;
  }
  if (name === 'NotAllowedError' || /permission/i.test(msg)) {
    return `${kind} permission was blocked. Allow access in your browser bar and retry${
      kind === 'Camera' ? ', or continue with screen share and mic.' : '.'
    }`;
  }
  if (name === 'NotFoundError') {
    return `No ${kind.toLowerCase()} detected.${kind === 'Camera' ? ' No camera is required.' : ''}`;
  }
  return `${kind} could not start (${msg || name || 'error'}).`;
}

function buildEmbedUrl(youtubeId) {
  if (!/^[A-Za-z0-9_-]{11}$/.test(String(youtubeId || ''))) return '';
  return `https://www.youtube-nocookie.com/embed/${youtubeId}?rel=0&autoplay=1`;
}

export default function LiveClassPage() {
  const { id: lectureId } = useParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { user } = useAuth();

  const isParent = user?.role === 'parent';
  const liveQuery = useLiveState(lectureId, { enabled: !isParent });
  const startMut = useStartLiveClass();
  const endMut = useEndLiveClass();
  const joinMut = useJoinLiveClass();

  const [connState, setConnState] = useState('disconnected'); // disconnected|connecting|connected|reconnecting|duplicate|kicked
  const [banner, setBanner] = useState('');
  const [camOn, setCamOn] = useState(false);
  const [micOn, setMicOn] = useState(false);
  const [screenOn, setScreenOn] = useState(false);
  const [classEnded, setClassEnded] = useState(false);
  const [waitingTeacher, setWaitingTeacher] = useState(false);
  const [mode, setMode] = useState('livekit');
  const [youtubeId, setYoutubeId] = useState('');
  const [recActiveAll, setRecActiveAll] = useState(false);
  const [chatDisabled, setChatDisabled] = useState(false);
  const [raisedHands, setRaisedHands] = useState([]);
  const [myHandRaised, setMyHandRaised] = useState(false);
  const [myMicGranted, setMyMicGranted] = useState(false);
  const [conversationId, setConversationId] = useState(null);
  const [messages, setMessages] = useState([]);
  const [chatText, setChatText] = useState('');
  const [chatErr, setChatErr] = useState('');
  const [showChatMobile, setShowChatMobile] = useState(true);
  const [showEndModal, setShowEndModal] = useState(false);
  const [endSaveWarning, setEndSaveWarning] = useState('');
  const [showYouTubeModal, setShowYouTubeModal] = useState(false);
  const [ytInput, setYtInput] = useState('');
  const [ytErr, setYtErr] = useState('');
  const [showRecLinksModal, setShowRecLinksModal] = useState(false);
  const [postEndTeacher, setPostEndTeacher] = useState(false);

  const roomRef = useRef(null);
  const stageVideoRef = useRef(null);
  const remoteAudioRef = useRef(null);
  const localCamRef = useRef(null);
  const chatEndRef = useRef(null);
  const mountedRef = useRef(true);

  const liveState = liveQuery.data;
  const myRole = liveState?.myRole || user?.role;
  const isTeacher = myRole === 'teacher';
  const isAdmin = myRole === 'admin';
  const isStudent = myRole === 'student';

  const recorder = useLectureRecorder({
    lectureId,
    ownerUserId: user?.id,
    batchName: liveState?.batchName,
    subjectName: liveState?.subjectName,
    date: liveState?.date,
    roomRef,
  });

  // Keep recorder ref accessible inside Socket.IO / disconnect handlers without stale closures.
  const recorderRef = useRef(recorder);
  recorderRef.current = recorder;

  // Warn teacher before closing/refreshing tab while live or recording.
  useEffect(() => {
    if (!isTeacher || (liveState?.status !== 'live' && !recorder.isRecording)) return undefined;
    const onBeforeUnload = (e) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [isTeacher, liveState?.status, recorder.isRecording]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (roomRef.current) {
        roomRef.current.disconnect();
        roomRef.current = null;
      }
    };
  }, []);

  // Hydrate reactive state from server liveState
  useEffect(() => {
    if (!liveState) return;
    setMode(liveState.mode || 'livekit');
    setYoutubeId(liveState.youtubeId || '');
    setRecActiveAll(Boolean(liveState.isRecording));
    setChatDisabled(Boolean(liveState.chatDisabled));
    setRaisedHands(liveState.raisedHands || []);
    setWaitingTeacher(Boolean(liveState.waitingForTeacher));
    if (liveState.conversationId) setConversationId(liveState.conversationId);
    if (isStudent) {
      const mine = (liveState.raisedHands || []).find((h) => h.userId === user?.id);
      setMyHandRaised(Boolean(mine));
      setMyMicGranted(Boolean(mine?.micGranted));
    }
    if (liveState.status === 'completed' && !postEndTeacher) {
      setClassEnded(true);
    }
  }, [liveState, isStudent, user?.id, postEndTeacher]);

  // Load chat history once conversationId is known
  useEffect(() => {
    if (!conversationId) return;
    fetchConversationMessages(conversationId)
      .then((items) => {
        if (mountedRef.current) setMessages(items);
      })
      .catch(() => {});
  }, [conversationId]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length]);

  const attachTracks = useCallback((room) => {
    const stage = stageVideoRef.current;
    const audioBox = remoteAudioRef.current;
    if (!stage || !audioBox) return;

    stage.innerHTML = '';
    audioBox.innerHTML = '';

    // Pick screen share first, then camera; teacher remote first for students/admin.
    let chosenVideoPub = null;
    let chosenLabel = '';

    for (const rp of room.remoteParticipants.values()) {
      for (const pub of rp.trackPublications.values()) {
        if (pub.track?.kind === Track.Kind.Audio && pub.track.mediaStreamTrack) {
          const a = pub.track.attach();
          a.autoplay = true;
          audioBox.appendChild(a);
          if (isTeacher) {
            recorderRef.current.attachRemoteAudioTrack(pub.track.mediaStreamTrack);
          }
        }
        if (pub.track?.kind === Track.Kind.Video && !pub.isMuted) {
          if (pub.source === Track.Source.ScreenShare) {
            chosenVideoPub = pub;
            chosenLabel = `${rp.name || 'Teacher'} (Screen)`;
          } else if (!chosenVideoPub && pub.source === Track.Source.Camera) {
            chosenVideoPub = pub;
            chosenLabel = rp.name || 'Teacher';
          }
        }
      }
    }

    // For teacher preview on main stage: show own screen share if active, else own camera.
    if (isTeacher) {
      const lp = room.localParticipant;
      const scrPub = lp.getTrackPublication(Track.Source.ScreenShare);
      const camPub = lp.getTrackPublication(Track.Source.Camera);
      if (scrPub?.track && !scrPub.isMuted) {
        chosenVideoPub = scrPub;
        chosenLabel = 'Your screen';
      } else if (camPub?.track && !camPub.isMuted) {
        chosenVideoPub = camPub;
        chosenLabel = 'Your camera';
      }
      setCamOn(Boolean(camPub && !camPub.isMuted && camPub.track?.mediaStreamTrack?.readyState === 'live'));
      setScreenOn(Boolean(scrPub && !scrPub.isMuted && scrPub.track?.mediaStreamTrack?.readyState === 'live'));
      const micPub = lp.getTrackPublication(Track.Source.Microphone);
      setMicOn(Boolean(micPub && !micPub.isMuted && micPub.track?.mediaStreamTrack?.readyState === 'live'));

      if (localCamRef.current) {
        localCamRef.current.innerHTML = '';
        if (scrPub?.track && camPub?.track && !camPub.isMuted) {
          const pip = camPub.track.attach();
          pip.muted = true;
          pip.playsInline = true;
          pip.className = 'h-full w-full object-cover';
          localCamRef.current.appendChild(pip);
        }
      }
    }

    if (chosenVideoPub?.track) {
      const el = chosenVideoPub.track.attach();
      el.playsInline = true;
      el.autoplay = true;
      if (isTeacher) el.muted = true;
      el.className = 'h-full w-full object-contain';
      stage.appendChild(el);
      const badge = document.createElement('div');
      badge.className = 'sr-only';
      badge.textContent = chosenLabel;
      stage.appendChild(badge);
    }
  }, [isTeacher]);

  const connectLiveKit = useCallback(
    async (joinPayload) => {
      if (roomRef.current) {
        await roomRef.current.disconnect().catch(() => {});
        roomRef.current = null;
      }
      if (joinPayload.conversationId) setConversationId(joinPayload.conversationId);
      setMode(joinPayload.mode || 'livekit');
      setYoutubeId(joinPayload.youtubeId || '');
      setClassEnded(false);

      if (joinPayload.mode === 'youtube') {
        setConnState('connected');
        return;
      }
      if (!joinPayload.livekit?.token || !joinPayload.livekit?.url) {
        setBanner(
          joinPayload.livekitError?.message ||
            'Live video is unavailable right now. The teacher can switch to a YouTube backup link.'
        );
        setConnState('disconnected');
        return;
      }

      setConnState('connecting');
      const room = new Room({ adaptiveStream: true, dynacast: true });

      room.on(RoomEvent.Connected, () => {
        if (!mountedRef.current) return;
        setConnState('connected');
        setBanner('');
        attachTracks(room);
      });
      room.on(RoomEvent.Reconnecting, () => {
        if (!mountedRef.current) return;
        setConnState('reconnecting');
        if (isTeacher && recorderRef.current.isRecording) {
          recorderRef.current.stopRecording();
        }
      });
      room.on(RoomEvent.Reconnected, () => {
        if (!mountedRef.current) return;
        setConnState('connected');
        attachTracks(room);
      });
      room.on(RoomEvent.Disconnected, (reason) => {
        if (!mountedRef.current) return;
        if (isTeacher && recorderRef.current.isRecording) {
          recorderRef.current.stopRecording();
        }
        setCamOn(false);
        setMicOn(false);
        setScreenOn(false);
        if (reason === DisconnectReason.DUPLICATE_IDENTITY) {
          setConnState('duplicate');
        } else if (reason === DisconnectReason.PARTICIPANT_REMOVED) {
          setConnState('kicked');
        } else {
          setConnState('disconnected');
        }
      });
      room.on(RoomEvent.TrackSubscribed, (_t, pub) => {
        attachTracks(room);
        if (isTeacher && pub.track?.kind === Track.Kind.Audio && pub.track.mediaStreamTrack) {
          recorderRef.current.attachRemoteAudioTrack(pub.track.mediaStreamTrack);
        }
      });
      room.on(RoomEvent.TrackUnsubscribed, () => attachTracks(room));
      room.on(RoomEvent.TrackMuted, () => attachTracks(room));
      room.on(RoomEvent.TrackUnmuted, () => attachTracks(room));
      room.on(RoomEvent.LocalTrackPublished, () => {
        attachTracks(room);
        if (isTeacher) recorderRef.current.handleSourceChanged();
      });
      room.on(RoomEvent.LocalTrackUnpublished, () => {
        attachTracks(room);
        if (isTeacher) recorderRef.current.handleSourceChanged();
      });
      room.on(RoomEvent.ParticipantConnected, (p) => {
        if (p.identity.startsWith('teacher_')) setWaitingTeacher(false);
      });
      room.on(RoomEvent.ParticipantDisconnected, (p) => {
        if (p.identity.startsWith('teacher_') && !isTeacher) setWaitingTeacher(true);
        attachTracks(room);
      });

      try {
        await room.connect(joinPayload.livekit.url, joinPayload.livekit.token);
        roomRef.current = room;
        // Students ALWAYS stay muted on join (server also enforces canPublish: false).
      } catch (err) {
        setConnState('disconnected');
        setBanner(err?.message || 'Could not connect to live class.');
      }
    },
    [attachTracks, isTeacher]
  );

  const joinMutRef = useRef(joinMut);
  joinMutRef.current = joinMut;
  const refetchLiveRef = useRef(liveQuery.refetch);
  refetchLiveRef.current = liveQuery.refetch;
  const joinStartedRef = useRef(false);

  // One-click automatic join for students/admin/live teacher once liveState loads.
  useEffect(() => {
    if (!liveState || joinStartedRef.current || isParent) return;
    if (liveState.status === 'live') {
      joinStartedRef.current = true;
      joinMutRef.current
        .mutateAsync(lectureId)
        .then((res) => connectLiveKit(res))
        .catch((err) => {
          if (err?.code === 'REMOVED_FROM_CLASS') setConnState('kicked');
          else setBanner(err?.message || 'Could not join this class.');
        });
    }
  }, [liveState?.status, isParent, lectureId, connectLiveKit]);

  // Authenticated Socket.IO real-time updates (chat, hands, REC, external End Class!)
  useEffect(() => {
    if (isParent || !lectureId) return undefined;
    const socket = connectSocket();

    const joinSocketRoom = () => {
      socket.emit('class:join', { lectureId });
      if (conversationId) {
        fetchConversationMessages(conversationId)
          .then((items) => mountedRef.current && setMessages(items))
          .catch(() => {});
      }
    };
    socket.on('connect', joinSocketRoom);
    if (socket.connected) socket.emit('class:join', { lectureId });

    const onStatus = async (payload) => {
      if (payload.lectureId !== lectureId) return;
      if (typeof payload.isRecording === 'boolean') setRecActiveAll(payload.isRecording);
      if (payload.mode) setMode(payload.mode);
      if (payload.youtubeId) setYoutubeId(payload.youtubeId);
      if (typeof payload.chatDisabled === 'boolean') setChatDisabled(payload.chatDisabled);

      if (payload.mutedAll && isStudent && roomRef.current) {
        setMyMicGranted(false);
        await roomRef.current.localParticipant.setMicrophoneEnabled(false).catch(() => {});
        setMicOn(false);
      }

      // Addition #2: external end (auto-end, or another tab ending/restarting) stops & saves recorder!
      if (payload.status === 'completed') {
        if (isTeacher && recorderRef.current.isRecording) {
          await recorderRef.current.stopRecording({ releaseLock: false });
        }
        await roomRef.current?.disconnect().catch(() => {});
        roomRef.current = null;
        setClassEnded(true);
        setConnState('disconnected');
        if (isTeacher) setPostEndTeacher(true);
        refetchLiveRef.current();
      }
    };

    const onChat = (msg) => {
      setMessages((prev) => (prev.some((m) => m.id === msg.id) ? prev : [...prev, msg]));
    };
    const onChatDeleted = ({ messageId }) => {
      setMessages((prev) => prev.map((m) => (m.id === messageId ? { ...m, deleted: true, text: '' } : m)));
    };
    const onHand = (payload) => {
      if (payload.lectureId !== lectureId) return;
      if (isStudent && payload.userId === user?.id) {
        if (typeof payload.raised === 'boolean') setMyHandRaised(payload.raised);
        if (typeof payload.micGranted === 'boolean') {
          setMyMicGranted(payload.micGranted);
          if (!payload.micGranted && roomRef.current) {
            roomRef.current.localParticipant.setMicrophoneEnabled(false).catch(() => {});
            setMicOn(false);
          }
        }
      } else {
        refetchLiveRef.current();
      }
    };
    const onChatToggle = ({ chatDisabled: d }) => setChatDisabled(Boolean(d));
    const onKicked = ({ userId }) => {
      if (userId === user?.id) {
        roomRef.current?.disconnect().catch(() => {});
        setConnState('kicked');
      }
    };
    const onPollUpdate = (payload) => {
      if (payload?.lectureId === lectureId) {
        qc.invalidateQueries({ queryKey: ['lecture-polls', lectureId] });
      }
    };

    socket.on('class:status', onStatus);
    socket.on('chat:message', onChat);
    socket.on('chat:message_deleted', onChatDeleted);
    socket.on('class:hand', onHand);
    socket.on('class:chat_toggle', onChatToggle);
    socket.on('class:kicked', onKicked);
    socket.on('poll:update', onPollUpdate);

    return () => {
      socket.emit('class:leave', { lectureId });
      socket.off('connect', joinSocketRoom);
      socket.off('class:status', onStatus);
      socket.off('chat:message', onChat);
      socket.off('chat:message_deleted', onChatDeleted);
      socket.off('class:hand', onHand);
      socket.off('class:chat_toggle', onChatToggle);
      socket.off('class:kicked', onKicked);
      socket.off('poll:update', onPollUpdate);
    };
  }, [lectureId, conversationId, isParent, isStudent, isTeacher, user?.id, qc]);

  if (isParent) {
    return (
      <div className="mx-auto max-w-xl p-6">
        <Card className="space-y-2 text-center">
          <h1 className="text-lg font-semibold text-text">Parents cannot join live classes</h1>
          <p className="text-sm text-muted">
            You can track attendance, syllabus progress, and class updates from your Children page.
          </p>
          <Button variant="outline" onClick={() => navigate('/parent/children')}>
            Back to Children
          </Button>
        </Card>
      </div>
    );
  }

  if (liveQuery.isLoading) {
    return (
      <div className="mx-auto max-w-6xl space-y-4 p-4">
        <Skeleton className="h-10 w-64" />
        <Skeleton className="aspect-video w-full rounded-card" />
      </div>
    );
  }

  if (liveQuery.error) {
    return (
      <div className="mx-auto max-w-xl p-6">
        <Card className="space-y-3 text-center">
          <h1 className="text-lg font-semibold text-danger">Unable to open class</h1>
          <p className="text-sm text-muted">
            {liveQuery.error?.message || 'Access denied or class not found.'}
          </p>
          <Button variant="outline" onClick={() => navigate(-1)}>
            Go Back
          </Button>
        </Card>
      </div>
    );
  }

  const handleStartClass = async () => {
    setBanner('');
    try {
      const res = await startMut.mutateAsync(lectureId);
      setPostEndTeacher(false);
      setClassEnded(false);
      if (res.warning?.message) setBanner(res.warning.message);
      await connectLiveKit(res);
      liveQuery.refetch();
    } catch (err) {
      setBanner(err?.message || 'Could not start class.');
    }
  };

  // Addition #1: Stop & finish saving recording FIRST, THEN end class!
  const handleConfirmEndClass = async () => {
    setEndSaveWarning('');
    if (recorder.isRecording) {
      const saveRes = await recorder.stopRecording();
      if (!saveRes.ok && saveRes.warning) {
        setEndSaveWarning(saveRes.warning);
      }
    }
    try {
      await endMut.mutateAsync(lectureId);
      await roomRef.current?.disconnect().catch(() => {});
      roomRef.current = null;
      setShowEndModal(false);
      setClassEnded(true);
      setPostEndTeacher(true);
      setConnState('disconnected');
    } catch (err) {
      setBanner(err?.message || 'Could not end class.');
      setShowEndModal(false);
    }
  };

  const handleStudentLeave = async () => {
    await roomRef.current?.disconnect().catch(() => {});
    roomRef.current = null;
    navigate(isAdmin ? '/admin/calendar' : '/student/batch');
  };

  const handleRejoin = async () => {
    setBanner('');
    try {
      const res = await joinMut.mutateAsync(lectureId);
      await connectLiveKit(res);
    } catch (err) {
      setBanner(err?.message || 'Could not rejoin class.');
    }
  };

  const toggleCam = async () => {
    const room = roomRef.current;
    if (!room) return;
    setBanner('');
    try {
      await room.localParticipant.setCameraEnabled(!room.localParticipant.isCameraEnabled);
      attachTracks(room);
    } catch (err) {
      setBanner(formatMediaError(err, 'Camera'));
    }
  };

  const toggleMic = async () => {
    const room = roomRef.current;
    if (!room) return;
    setBanner('');
    try {
      await room.localParticipant.setMicrophoneEnabled(!room.localParticipant.isMicrophoneEnabled);
      attachTracks(room);
    } catch (err) {
      setBanner(formatMediaError(err, 'Microphone'));
    }
  };

  const toggleScreen = async () => {
    const room = roomRef.current;
    if (!room) return;
    setBanner('');
    try {
      const next = !room.localParticipant.isScreenShareEnabled;
      await room.localParticipant.setScreenShareEnabled(next, next ? { audio: true } : undefined);
      attachTracks(room);
    } catch (err) {
      setBanner(formatMediaError(err, 'Screen share'));
    }
  };

  const handleToggleHand = async () => {
    try {
      const res = await setHandApi(lectureId, !myHandRaised);
      setMyHandRaised(res.raised);
      if (!res.raised) setMyMicGranted(false);
    } catch (err) {
      setBanner(err?.message || 'Could not update hand.');
    }
  };

  const handleGrantMic = async (userId, allow) => {
    try {
      await setParticipantMicApi(lectureId, userId, allow);
      liveQuery.refetch();
    } catch (err) {
      setBanner(err?.message || 'Could not update microphone permission.');
    }
  };

  const handleMuteAll = async () => {
    try {
      await muteAllApi(lectureId);
      liveQuery.refetch();
    } catch (err) {
      setBanner(err?.message || 'Could not mute participants.');
    }
  };

  const handleRemoveStudent = async (userId) => {
    try {
      await removeParticipantApi(lectureId, userId);
      liveQuery.refetch();
    } catch (err) {
      setBanner(err?.message || 'Could not remove student.');
    }
  };

  const handleToggleChat = async () => {
    try {
      const res = await toggleChatApi(lectureId, !chatDisabled);
      setChatDisabled(res.chatDisabled);
    } catch (err) {
      setBanner(err?.message || 'Could not update chat setting.');
    }
  };

  const handleSendMessage = async (e) => {
    e.preventDefault();
    if (!conversationId || !chatText.trim()) return;
    setChatErr('');
    try {
      const sent = await sendChatMessageRest(conversationId, chatText.trim());
      setMessages((prev) => (prev.some((m) => m.id === sent.id) ? prev : [...prev, sent]));
      setChatText('');
    } catch (err) {
      setChatErr(err?.message || 'Message could not be sent.');
    }
  };

  const handleDeleteMsg = async (messageId) => {
    if (!conversationId) return;
    try {
      await deleteChatMessageRest(conversationId, messageId);
      setMessages((prev) => prev.map((m) => (m.id === messageId ? { ...m, deleted: true, text: '' } : m)));
    } catch {
      // ignore
    }
  };

  const handleSwitchYouTube = async () => {
    setYtErr('');
    try {
      const res = await switchYouTubeApi(lectureId, ytInput.trim());
      setMode('youtube');
      setYoutubeId(res.youtubeId);
      setShowYouTubeModal(false);
      setYtInput('');
    } catch (err) {
      setYtErr(err?.message || 'Enter a valid YouTube link.');
    }
  };

  // Post-end screen for teacher (downloads saved parts + direct link to attendance & topic logging)
  if (isTeacher && postEndTeacher) {
    return (
      <div className="mx-auto max-w-3xl space-y-4 p-4 md:p-6">
        <Card className="space-y-3">
          <h1 className="text-xl font-semibold text-text">Class ended</h1>
          <p className="text-sm text-muted">
            {liveState.subjectName} · {liveState.batchName} ({liveState.date})
          </p>
          {endSaveWarning && (
            <div className="rounded-input border border-accent/40 bg-accent/10 p-3 text-sm text-text">
              {endSaveWarning}
            </div>
          )}
          <div className="flex flex-wrap gap-2 pt-2">
            <Button onClick={() => navigate(`/teacher/lectures/${lectureId}/log`)}>
              Mark Attendance &amp; Log Topics
            </Button>
            <Button variant="outline" onClick={() => setShowRecLinksModal(true)}>
              <Link2 className="h-4 w-4" /> Add Recording Links
            </Button>
            {liveState?.canRestart && (
              <Button variant="outline" onClick={handleStartClass}>
                Restart Class
              </Button>
            )}
          </div>
        </Card>

        <SavedRecordingsCard lectureId={lectureId} />

        <RecordingLinksModal
          open={showRecLinksModal}
          onClose={() => setShowRecLinksModal(false)}
          lectureId={lectureId}
        />
      </div>
    );
  }

  return (
    <div className="mx-auto flex w-full min-w-0 max-w-7xl flex-col gap-3 overflow-x-hidden p-2 sm:p-4 md:p-5">
      {/* Minimal Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h1 className="truncate text-lg font-semibold text-text">
              {liveState.subjectName || 'Live Class'}
            </h1>
            {(recActiveAll || recorder.isRecording) && (
              <Badge variant="danger">REC</Badge>
            )}
            {connState === 'reconnecting' && <Badge variant="warning">Reconnecting</Badge>}
          </div>
          <p className="text-xs text-muted">
            {liveState.batchName} · {liveState.teacherName}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button
            size="sm"
            variant="outline"
            className="lg:hidden"
            onClick={() => setShowChatMobile((v) => !v)}
          >
            <MessageSquare className="h-4 w-4" /> Chat
          </Button>
          {isTeacher ? (
            liveState.status === 'live' ? (
              <Button size="sm" variant="danger" onClick={() => setShowEndModal(true)}>
                End Class
              </Button>
            ) : (
              <Button size="sm" loading={startMut.isPending} onClick={handleStartClass}>
                {liveState.canRestart ? 'Restart Class' : 'Start Class'}
              </Button>
            )
          ) : (
            <Button size="sm" variant="outline" onClick={handleStudentLeave}>
              <LogOut className="h-4 w-4" /> Leave
            </Button>
          )}
        </div>
      </div>

      {/* Non-blocking notices */}
      {banner && (
        <div className="rounded-input border border-accent/40 bg-accent/10 px-3 py-2 text-sm text-text">
          {banner}
        </div>
      )}
      {isTeacher && recorder.storageWarning && (
        <div className="rounded-input border border-accent/40 bg-accent/10 px-3 py-2 text-sm text-text">
          {recorder.storageWarning}
        </div>
      )}
      {isTeacher && recorder.recorderError && (
        <div className="rounded-input border border-danger/40 bg-danger/10 px-3 py-2 text-sm text-danger">
          {recorder.recorderError}
        </div>
      )}

      {/* Main Stage + Chat */}
      <div className="grid min-w-0 gap-3 lg:grid-cols-3">
        <div className="min-w-0 space-y-3 lg:col-span-2">
          <div className="relative aspect-video w-full overflow-hidden rounded-card border border-border bg-bg">
            {classEnded ? (
              <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
                <h2 className="text-xl font-semibold text-text">Class ended</h2>
                <p className="text-sm text-muted">This live session has finished.</p>
                {isTeacher && liveState.canRestart && (
                  <Button onClick={handleStartClass}>Restart Class</Button>
                )}
              </div>
            ) : connState === 'kicked' ? (
              <div className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center">
                <h2 className="text-lg font-semibold text-danger">Removed from class</h2>
                <p className="text-sm text-muted">You can no longer rejoin this live session.</p>
              </div>
            ) : connState === 'duplicate' ? (
              <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
                <h2 className="text-lg font-semibold text-text">Opened on another device</h2>
                <p className="text-sm text-muted">This account joined the class in another tab or device.</p>
                <Button onClick={handleRejoin}>Rejoin Here</Button>
              </div>
            ) : mode === 'youtube' && youtubeId ? (
              <iframe
                src={buildEmbedUrl(youtubeId)}
                title="Live backup stream"
                className="h-full w-full"
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                allowFullScreen
              />
            ) : liveState.status !== 'live' ? (
              <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
                <h2 className="text-lg font-semibold text-text">Class has not started yet</h2>
                {isTeacher && (
                  <Button loading={startMut.isPending} onClick={handleStartClass}>
                    Start Class
                  </Button>
                )}
              </div>
            ) : (
              <>
                <div ref={stageVideoRef} className="h-full w-full" />
                {waitingTeacher && !isTeacher && (
                  <div className="absolute inset-0 flex items-center justify-center bg-bg/90 p-4 text-center">
                    <p className="text-base font-medium text-text">Waiting for teacher...</p>
                  </div>
                )}
                {isTeacher && screenOn && camOn && (
                  <div
                    ref={localCamRef}
                    className="absolute bottom-2 right-2 h-24 w-32 overflow-hidden rounded-input border border-border bg-surface"
                  />
                )}
              </>
            )}
            <div ref={remoteAudioRef} className="hidden" />
          </div>

          {/* Controls */}
          {liveState.status === 'live' && !classEnded && (
            <div className="flex flex-wrap items-center gap-2 rounded-card border border-border bg-surface p-2.5">
              {isTeacher && (
                <>
                  <Button size="sm" variant={micOn ? 'primary' : 'outline'} onClick={toggleMic}>
                    {micOn ? <Mic className="h-4 w-4" /> : <MicOff className="h-4 w-4" />}
                    {micOn ? 'Mic On' : 'Mic Off'}
                  </Button>
                  <Button size="sm" variant={camOn ? 'primary' : 'outline'} onClick={toggleCam}>
                    {camOn ? <Camera className="h-4 w-4" /> : <CameraOff className="h-4 w-4" />}
                    {camOn ? 'Cam On' : 'Cam Off'}
                  </Button>
                  <Button size="sm" variant={screenOn ? 'primary' : 'outline'} onClick={toggleScreen}>
                    {screenOn ? <Monitor className="h-4 w-4" /> : <MonitorOff className="h-4 w-4" />}
                    {screenOn ? 'Stop Share' : 'Share Screen'}
                  </Button>
                  {!recorder.isRecording ? (
                    <Button size="sm" variant="outline" onClick={recorder.startRecording}>
                      <CircleDot className="h-4 w-4 text-danger" /> Record
                    </Button>
                  ) : (
                    <Button size="sm" variant="danger" onClick={() => recorder.stopRecording()}>
                      <Square className="h-4 w-4" /> Stop REC
                    </Button>
                  )}
                  <Button size="sm" variant="outline" onClick={handleMuteAll}>
                    <VolumeX className="h-4 w-4" /> Mute All
                  </Button>
                  <Button size="sm" variant="outline" onClick={handleToggleChat}>
                    {chatDisabled ? (
                      <>
                        <MessageSquare className="h-4 w-4" /> Enable Chat
                      </>
                    ) : (
                      <>
                        <MessageSquareOff className="h-4 w-4" /> Disable Chat
                      </>
                    )}
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => setShowYouTubeModal(true)}>
                    <Youtube className="h-4 w-4" /> YouTube Backup
                  </Button>
                </>
              )}

              {isStudent && (
                <>
                  <Button
                    size="sm"
                    variant={myHandRaised ? 'primary' : 'outline'}
                    onClick={handleToggleHand}
                  >
                    <Hand className="h-4 w-4" />
                    {myHandRaised ? 'Lower Hand' : 'Raise Hand'}
                  </Button>
                  {myMicGranted && (
                    <Button size="sm" variant={micOn ? 'primary' : 'outline'} onClick={toggleMic}>
                      {micOn ? <Mic className="h-4 w-4" /> : <MicOff className="h-4 w-4" />}
                      {micOn ? 'Mute Mic' : 'Unmute Mic'}
                    </Button>
                  )}
                </>
              )}

              {isAdmin && (
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant="neutral">Observer mode</Badge>
                  <Button size="sm" variant="outline" onClick={() => setShowRecLinksModal(true)}>
                    <Link2 className="h-4 w-4" /> Recording Links
                  </Button>
                </div>
              )}
            </div>
          )}

          {/* Teacher raised hands queue */}
          {isTeacher && raisedHands.length > 0 && (
            <Card className="space-y-2 p-3">
              <div className="text-sm font-semibold text-text">Raised Hands ({raisedHands.length})</div>
              <ul className="space-y-1.5">
                {raisedHands.map((h) => (
                  <li
                    key={h.userId}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-input border border-border bg-bg px-3 py-2 text-sm"
                  >
                    <span className="font-medium text-text">{h.name || 'Student'}</span>
                    <div className="flex gap-1.5">
                      <Button
                        size="sm"
                        variant={h.micGranted ? 'primary' : 'outline'}
                        onClick={() => handleGrantMic(h.userId, !h.micGranted)}
                      >
                        {h.micGranted ? 'Revoke Mic' : 'Allow Mic'}
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        aria-label="Remove student"
                        onClick={() => handleRemoveStudent(h.userId)}
                      >
                        <UserX className="h-4 w-4 text-danger" />
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
            </Card>
          )}

          {/* Live Polls (teacher create/close/live counts; student vote + results after close) */}
          <LivePollsPanel
            lectureId={lectureId}
            isTeacher={isTeacher}
            isStudent={isStudent}
            isLive={liveState.status === 'live'}
          />
        </div>

        {/* Live Chat Panel */}
        <Card className={`flex h-[420px] min-w-0 flex-col p-3 lg:h-[520px] ${showChatMobile ? '' : 'hidden lg:flex'}`}>
          <div className="flex items-center justify-between border-b border-border pb-2">
            <h2 className="text-sm font-semibold text-text">Class Chat</h2>
            {chatDisabled && <Badge variant="warning">Disabled</Badge>}
          </div>

          <div className="flex-1 space-y-2 overflow-y-auto py-3 text-sm">
            {messages.length === 0 ? (
              <p className="text-center text-xs text-muted">No messages yet.</p>
            ) : (
              messages.map((m) => (
                <div key={m.id} className="group flex items-start justify-between gap-2 rounded-input bg-bg px-2.5 py-1.5">
                  <div className="min-w-0">
                    <span className="text-xs font-semibold text-primary">
                      {m.senderName}
                      {m.senderRole === 'teacher' ? ' (Teacher)' : ''}
                    </span>
                    <p className={m.deleted ? 'italic text-xs text-muted' : 'break-words text-text'}>
                      {m.deleted ? 'Message removed' : m.text}
                    </p>
                  </div>
                  {(isTeacher || isAdmin) && !m.deleted && (
                    <button
                      type="button"
                      className="shrink-0 text-muted hover:text-danger"
                      aria-label="Delete message"
                      onClick={() => handleDeleteMsg(m.id)}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              ))
            )}
            <div ref={chatEndRef} />
          </div>

          {!classEnded && (
            <form onSubmit={handleSendMessage} className="space-y-1.5 border-t border-border pt-2">
              {chatErr && <p className="text-xs text-danger">{chatErr}</p>}
              <div className="flex gap-2">
                <input
                  type="text"
                  value={chatText}
                  onChange={(e) => setChatText(e.target.value)}
                  disabled={isStudent && chatDisabled}
                  placeholder={
                    isStudent && chatDisabled ? 'Chat disabled by teacher' : 'Type a message...'
                  }
                  className="h-10 min-w-0 flex-1 rounded-input border border-border bg-bg px-3 text-sm text-text placeholder:text-muted disabled:opacity-60"
                />
                <Button size="sm" type="submit" disabled={(isStudent && chatDisabled) || !chatText.trim()}>
                  <Send className="h-4 w-4" />
                </Button>
              </div>
            </form>
          )}
        </Card>
      </div>

      {/* Saved parts on this device (teacher only, persists across refresh/logout) */}
      {isTeacher && <SavedRecordingsCard lectureId={lectureId} />}

      {/* End Class Confirmation Modal */}
      <Modal open={showEndModal} onClose={() => setShowEndModal(false)} title="End this live class?">
        <div className="space-y-4">
          <p className="text-sm text-text">
            {recorder.isRecording
              ? 'Recording will stop and finish saving to this device first, then everyone will be disconnected and the room will close.'
              : 'Everyone will be disconnected, chat will close, and you will be taken to attendance and topic logging.'}
          </p>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setShowEndModal(false)}>
              Cancel
            </Button>
            <Button variant="danger" loading={endMut.isPending} onClick={handleConfirmEndClass}>
              End Class
            </Button>
          </div>
        </div>
      </Modal>

      {/* Switch to YouTube Backup Modal */}
      <Modal open={showYouTubeModal} onClose={() => setShowYouTubeModal(false)} title="Switch to YouTube Backup">
        <div className="space-y-4">
          <p className="text-sm text-muted">
            Paste a live YouTube stream link. Students stay in the same room with chat active. Absent suggestions will be skipped for this class.
          </p>
          <Input
            label="YouTube live link"
            placeholder="https://youtube.com/live/..."
            value={ytInput}
            onChange={(e) => setYtInput(e.target.value)}
            error={ytErr}
          />
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setShowYouTubeModal(false)}>
              Cancel
            </Button>
            <Button onClick={handleSwitchYouTube}>Switch Stream</Button>
          </div>
        </div>
      </Modal>

      <RecordingLinksModal
        open={showRecLinksModal}
        onClose={() => setShowRecLinksModal(false)}
        lectureId={lectureId}
      />
    </div>
  );
}
