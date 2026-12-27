import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  ArrowLeft,
  Download,
  Flag,
  Lock,
  Paperclip,
  Plus,
  Send,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import { apiClient } from '../../../lib/axios.js';
import { connectSocket } from '../../../lib/socket.js';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  Input,
  Modal,
  PageHeader,
  Skeleton,
  useToast,
} from '../../../components/ui/index.js';
import { useAuth } from '../../auth/api/AuthContext.jsx';
import {
  uploadPrivateAsset,
  useChatContacts,
  useConversations,
  useOpenConversation,
  useReportedMessages,
  useResolveChatReport,
} from '../../doubts/api/useDoubts.js';

function mergeDedupeMessages(existing, incoming) {
  const map = new Map();
  for (const m of existing) map.set(m.id, m);
  for (const m of incoming) map.set(m.id, m);
  return [...map.values()].sort((a, b) => {
    const dt = new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
    return dt !== 0 ? dt : String(a.id).localeCompare(String(b.id));
  });
}

export default function MessagesPage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  const isAdmin = user?.role === 'admin';
  const isTeacher = user?.role === 'teacher';

  const [tab, setTab] = useState('chats'); // 'chats' | 'reports' (admin only)
  const [activeId, setActiveId] = useState(searchParams.get('c') || '');
  const [messages, setMessages] = useState([]);
  const [hasMore, setHasMore] = useState(false);
  const [oldestId, setOldestId] = useState(null);
  const [loadingMsgs, setLoadingMsgs] = useState(false);

  const [draftText, setDraftText] = useState('');
  const [draftFile, setDraftFile] = useState(null);
  const [uploading, setUploading] = useState(false);
  const [sending, setSending] = useState(false);

  const [newChatOpen, setNewChatOpen] = useState(false);
  const [reportTarget, setReportTarget] = useState(null);
  const [reportReason, setReportReason] = useState('');
  const [muteOpen, setMuteOpen] = useState(false);
  const [muteStudentId, setMuteStudentId] = useState('');

  const lastMsgIdRef = useRef(null);
  const bottomRef = useRef(null);

  const convsQ = useConversations();
  const contactsQ = useChatContacts({ enabled: newChatOpen });
  const openMut = useOpenConversation();
  const reportsQ = useReportedMessages('open', { enabled: isAdmin && tab === 'reports' });
  const resolveReportMut = useResolveChatReport();

  const convs = convsQ.data || [];
  const activeConv = convs.find((c) => c.id === activeId) || null;

  useEffect(() => {
    const paramC = searchParams.get('c');
    if (paramC && paramC !== activeId) setActiveId(paramC);
  }, [searchParams]);

  const loadInitialMessages = useCallback(async (convId) => {
    if (!convId) return;
    setLoadingMsgs(true);
    try {
      const res = await apiClient.get(`/conversations/${convId}/messages`, { params: { limit: 30 } });
      const items = res.data || [];
      setMessages(items);
      setHasMore(Boolean(res.meta?.hasMore));
      setOldestId(res.meta?.oldestId || null);
      lastMsgIdRef.current = items.length ? items[items.length - 1].id : null;
      await apiClient.post(`/conversations/${convId}/read`).catch(() => {});
      convsQ.refetch();
      setTimeout(() => bottomRef.current?.scrollIntoView({ behavior: 'auto' }), 50);
    } catch (err) {
      toast({ tone: 'error', message: err?.message || 'Could not load messages.' });
    } finally {
      setLoadingMsgs(false);
    }
  }, [toast]);

  const loadOlder = async () => {
    if (!activeId || !oldestId) return;
    try {
      const res = await apiClient.get(`/conversations/${activeId}/messages`, {
        params: { before: oldestId, limit: 30 },
      });
      const older = res.data || [];
      setMessages((prev) => mergeDedupeMessages(older, prev));
      setHasMore(Boolean(res.meta?.hasMore));
      setOldestId(res.meta?.oldestId || null);
    } catch (err) {
      toast({ tone: 'error', message: err?.message || 'Could not load older messages.' });
    }
  };

  // Load messages + join Socket.IO room + reconnect `?after=` catch-up!
  useEffect(() => {
    if (!activeId) return undefined;
    loadInitialMessages(activeId);

    const sock = connectSocket();
    const joinAndSync = () => {
      sock.emit('chat:join', { conversationId: activeId });
      // Catch up any missed messages on reconnect without duplicating!
      if (lastMsgIdRef.current) {
        apiClient
          .get(`/conversations/${activeId}/messages`, { params: { after: lastMsgIdRef.current, limit: 50 } })
          .then((res) => {
            const missed = res.data || [];
            if (missed.length) {
              setMessages((prev) => {
                const merged = mergeDedupeMessages(prev, missed);
                lastMsgIdRef.current = merged[merged.length - 1]?.id || lastMsgIdRef.current;
                return merged;
              });
            }
          })
          .catch(() => {});
      }
    };

    const onMessage = (msg) => {
      if (msg.conversationId !== activeId) return;
      setMessages((prev) => {
        const merged = mergeDedupeMessages(prev, [msg]);
        lastMsgIdRef.current = merged[merged.length - 1]?.id || lastMsgIdRef.current;
        return merged;
      });
      apiClient.post(`/conversations/${activeId}/read`).catch(() => {});
      convsQ.refetch();
      setTimeout(() => bottomRef.current?.scrollIntoView({ behavior: 'smooth' }), 40);
    };

    const onDeleted = ({ conversationId, messageId }) => {
      if (conversationId !== activeId) return;
      setMessages((prev) =>
        prev.map((m) => (m.id === messageId ? { ...m, deleted: true, text: '', hasFile: false } : m))
      );
    };

    const onSettings = ({ conversationId }) => {
      if (conversationId === activeId) convsQ.refetch();
    };

    sock.on('connect', joinAndSync);
    sock.on('chat:message', onMessage);
    sock.on('chat:message_deleted', onDeleted);
    sock.on('chat:settings', onSettings);
    if (sock.connected) sock.emit('chat:join', { conversationId: activeId });

    return () => {
      sock.off('connect', joinAndSync);
      sock.off('chat:message', onMessage);
      sock.off('chat:message_deleted', onDeleted);
      sock.off('chat:settings', onSettings);
      sock.emit('chat:leave', { conversationId: activeId });
    };
  }, [activeId]);

  const handleSend = async (e) => {
    e.preventDefault();
    if (!activeId || (!draftText.trim() && !draftFile)) return;
    setSending(true);
    try {
      const res = await apiClient.post(`/conversations/${activeId}/messages`, {
        text: draftText.trim(),
        file: draftFile ? { publicId: draftFile.publicId, name: draftFile.name } : null,
      });
      const msg = res.data.message;
      setMessages((prev) => {
        const merged = mergeDedupeMessages(prev, [msg]);
        lastMsgIdRef.current = merged[merged.length - 1]?.id || lastMsgIdRef.current;
        return merged;
      });
      setDraftText('');
      setDraftFile(null);
      setTimeout(() => bottomRef.current?.scrollIntoView({ behavior: 'smooth' }), 40);
    } catch (err) {
      toast({ tone: 'error', message: err?.message || 'Could not send message.' });
    } finally {
      setSending(false);
    }
  };

  const handleDeleteMsg = async (msgId) => {
    try {
      await apiClient.delete(`/conversations/${activeId}/messages/${msgId}`);
      toast({ tone: 'success', message: 'Message deleted.' });
    } catch (err) {
      toast({ tone: 'error', message: err?.message || 'Could not delete message.' });
    }
  };

  const handleReportSubmit = async () => {
    if (!reportTarget || !reportReason.trim()) return;
    try {
      await apiClient.post(`/conversations/${activeId}/messages/${reportTarget.id}/report`, {
        reason: reportReason.trim(),
      });
      toast({ tone: 'success', message: 'Message reported to administrators.' });
      setReportTarget(null);
      setReportReason('');
    } catch (err) {
      toast({ tone: 'error', message: err?.message || 'Could not report message.' });
    }
  };

  const handleToggleTeachersOnly = async () => {
    if (!activeConv) return;
    try {
      await apiClient.post(`/conversations/${activeConv.id}/settings`, {
        teachersOnly: !activeConv.teachersOnly,
      });
      toast({
        tone: 'success',
        message: !activeConv.teachersOnly ? 'Only teachers can post now.' : 'All members can post now.',
      });
      convsQ.refetch();
    } catch (err) {
      toast({ tone: 'error', message: err?.message || 'Could not update setting.' });
    }
  };

  const handleMuteToggle = async (muted) => {
    if (!activeConv || !muteStudentId) return;
    try {
      await apiClient.post(`/conversations/${activeConv.id}/mute`, {
        studentId: muteStudentId,
        muted,
      });
      toast({ tone: 'success', message: muted ? 'Student muted.' : 'Student unmuted.' });
      setMuteOpen(false);
      convsQ.refetch();
    } catch (err) {
      toast({ tone: 'error', message: err?.message || 'Could not update mute state.' });
    }
  };

  const handleStartDirect = async (c) => {
    try {
      const res = await openMut.mutateAsync({
        kind: 'direct',
        targetUserId: c.userId,
        ...(c.studentId ? { studentId: c.studentId } : {}),
      });
      setNewChatOpen(false);
      setActiveId(res.data.conversation.id);
      setSearchParams({ c: res.data.conversation.id }, { replace: true });
    } catch (err) {
      toast({ tone: 'error', message: err?.message || 'Could not open chat.' });
    }
  };

  const myId = String(user?.id || user?._id || '');

  return (
    <div className="space-y-4">
      <PageHeader
        title="Messages"
        description="Batch groups and direct teacher chats (plain text, private JPG/PNG/PDF)."
        actions={
          <div className="flex flex-wrap gap-2">
            {isAdmin && (
              <>
                <Button size="sm" variant={tab === 'chats' ? 'primary' : 'secondary'} onClick={() => setTab('chats')}>
                  Chats
                </Button>
                <Button size="sm" variant={tab === 'reports' ? 'primary' : 'secondary'} onClick={() => setTab('reports')}>
                  <ShieldAlert className="h-4 w-4" /> Reports
                </Button>
              </>
            )}
            {!isAdmin && tab === 'chats' && (
              <Button size="sm" onClick={() => setNewChatOpen(true)}>
                <Plus className="h-4 w-4" /> New Chat
              </Button>
            )}
          </div>
        }
      />

      {isAdmin && tab === 'reports' ? (
        <div className="space-y-3">
          {reportsQ.isLoading ? (
            <Skeleton className="h-32 rounded-card" />
          ) : (reportsQ.data || []).length === 0 ? (
            <EmptyState title="No open reports" description="All reported messages have been reviewed." />
          ) : (
            (reportsQ.data || []).map((rep) => (
              <Card key={rep.id} className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant="danger">Reported</Badge>
                    <span className="text-sm font-semibold text-text">
                      Sender: {rep.senderName} ({rep.senderRole})
                    </span>
                    {rep.deleted && <Badge variant="neutral">Deleted (backup shown)</Badge>}
                  </div>
                  <div className="flex gap-2">
                    <Button size="sm" variant="secondary" onClick={() => resolveReportMut.mutate({ messageId: rep.id, action: 'dismiss' })}>
                      Dismiss
                    </Button>
                    <Button size="sm" variant="danger" onClick={() => resolveReportMut.mutate({ messageId: rep.id, action: 'delete' })}>
                      Delete Message
                    </Button>
                  </div>
                </div>
                <div className="space-y-1 text-xs text-muted">
                  {(rep.reports || []).map((r, i) => (
                    <p key={i}>
                      Reported by <span className="font-semibold text-text">{r.reporterName}</span>: {r.reason}
                    </p>
                  ))}
                </div>
                <div className="space-y-1.5 rounded-input border border-border bg-bg p-3 text-xs">
                  <p className="font-semibold text-muted">Limited context (±2 messages)</p>
                  {(rep.context || []).map((ctx) => (
                    <div
                      key={ctx.id}
                      className={`rounded px-2 py-1.5 ${ctx.isTarget ? 'border border-danger bg-danger/10 text-text' : 'text-muted'}`}
                    >
                      <span className="font-semibold">{ctx.senderName}: </span>
                      <span>{ctx.text || '(attachment)'}</span>
                    </div>
                  ))}
                </div>
              </Card>
            ))
          )}
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-[290px_1fr]">
          {/* Conversation list */}
          <Card className={`space-y-2 p-3 ${activeId ? 'hidden md:block' : 'block'}`}>
            {convsQ.isLoading ? (
              <Skeleton className="h-40 rounded-input" />
            ) : convsQ.isError ? (
              <ErrorState message="Could not load conversations." onRetry={convsQ.refetch} />
            ) : convs.length === 0 ? (
              <EmptyState title="No conversations" description="Start a chat with your teacher or batch." />
            ) : (
              convs.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => {
                    setActiveId(c.id);
                    setSearchParams({ c: c.id }, { replace: true });
                  }}
                  className={`flex w-full items-start justify-between gap-2 rounded-input border p-2.5 text-left transition ${
                    c.id === activeId
                      ? 'border-primary bg-primary/10'
                      : 'border-border bg-bg hover:border-primary/50'
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-text">{c.title}</p>
                    <p className="truncate text-xs text-muted">{c.lastMessagePreview || c.subtitle}</p>
                  </div>
                  {c.unreadCount > 0 && <Badge variant="primary">{c.unreadCount}</Badge>}
                </button>
              ))
            )}
          </Card>

          {/* Active thread */}
          <Card className={`flex min-h-[460px] flex-col p-0 ${activeId ? 'flex' : 'hidden md:flex'}`}>
            {!activeConv ? (
              <div className="flex flex-1 items-center justify-center p-6 text-sm text-muted">
                Select a conversation to start messaging.
              </div>
            ) : (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border p-3">
                  <div className="flex items-center gap-2">
                    <Button variant="ghost" size="sm" className="md:hidden" onClick={() => { setActiveId(''); setSearchParams({}, { replace: true }); }}>
                      <ArrowLeft className="h-4 w-4" />
                    </Button>
                    <div>
                      <p className="font-heading text-base font-semibold text-text">{activeConv.title}</p>
                      <p className="text-xs text-muted">{activeConv.subtitle}</p>
                    </div>
                  </div>
                  {(isAdmin || isTeacher) && activeConv.kind === 'batch' && (
                    <div className="flex flex-wrap gap-1.5">
                      <Button size="sm" variant={activeConv.teachersOnly ? 'primary' : 'secondary'} onClick={handleToggleTeachersOnly}>
                        {activeConv.teachersOnly ? 'Teachers only: ON' : 'Teachers only: OFF'}
                      </Button>
                      <Button size="sm" variant="secondary" onClick={() => setMuteOpen(true)}>
                        Mute Student
                      </Button>
                    </div>
                  )}
                </div>

                <div className="flex-1 space-y-2.5 overflow-y-auto p-3">
                  {hasMore && (
                    <div className="text-center">
                      <Button variant="ghost" size="sm" onClick={loadOlder}>Load older messages</Button>
                    </div>
                  )}
                  {loadingMsgs ? (
                    <Skeleton className="h-24 rounded-input" />
                  ) : (
                    messages.map((m) => {
                      const mine = m.senderId === myId;
                      const canDelete = isAdmin || (isTeacher && activeConv.kind === 'batch');
                      return (
                        <div key={m.id} className={`flex flex-col ${mine ? 'items-end' : 'items-start'}`}>
                          <div className={`max-w-[85%] space-y-1 rounded-card border px-3 py-2 text-sm ${mine ? 'border-primary/40 bg-primary/10 text-text' : 'border-border bg-bg text-text'}`}>
                            {!mine && (
                              <p className="text-xs font-semibold text-primary">
                                {m.senderName} <span className="font-normal text-muted">({m.senderRole})</span>
                              </p>
                            )}
                            {m.deleted ? (
                              <p className="italic text-muted">Message deleted</p>
                            ) : (
                              <>
                                {m.text && <p className="whitespace-pre-wrap break-words">{m.text}</p>}
                                {m.hasFile && (
                                  <button
                                    type="button"
                                    className="inline-flex items-center gap-1 text-xs font-medium text-primary underline"
                                    onClick={() =>
                                      apiClient
                                        .get(`/conversations/${activeConv.id}/messages/${m.id}/file`)
                                        .then((r) => window.open(r.data.url, '_blank', 'noopener,noreferrer'))
                                        .catch((e) => toast({ tone: 'error', message: e.message }))
                                    }
                                  >
                                    <Download className="h-3.5 w-3.5" /> {m.fileName || 'Download'}
                                  </button>
                                )}
                              </>
                            )}
                            <div className="flex items-center justify-end gap-2 pt-0.5 text-[11px] text-muted">
                              <span>{new Date(m.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                              {!m.deleted && !mine && (
                                <button type="button" aria-label="Report message" onClick={() => { setReportTarget(m); setReportReason(''); }}>
                                  <Flag className="h-3 w-3 hover:text-danger" />
                                </button>
                              )}
                              {!m.deleted && canDelete && (
                                <button type="button" aria-label="Delete message" onClick={() => handleDeleteMsg(m.id)}>
                                  <Trash2 className="h-3 w-3 hover:text-danger" />
                                </button>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })
                  )}
                  <div ref={bottomRef} />
                </div>

                {!activeConv.canPost ? (
                  <div className="flex items-center gap-2 border-t border-border bg-bg p-3 text-xs text-muted">
                    <Lock className="h-4 w-4 shrink-0" />
                    <span>{activeConv.readOnlyReason || 'You cannot send messages here.'}</span>
                  </div>
                ) : (
                  <form onSubmit={handleSend} className="flex flex-wrap items-center gap-2 border-t border-border p-3">
                    <label className="cursor-pointer rounded-input border border-border bg-bg p-2 text-muted hover:text-text">
                      <Paperclip className="h-4 w-4" />
                      <input
                        type="file"
                        accept="image/jpeg,image/png,application/pdf"
                        className="hidden"
                        disabled={uploading}
                        onChange={async (e) => {
                          const f = e.target.files?.[0];
                          e.target.value = '';
                          if (!f) return;
                          setUploading(true);
                          try {
                            const up = await uploadPrivateAsset({ purpose: 'chat_file', file: f });
                            setDraftFile(up);
                          } catch (err) {
                            toast({ tone: 'error', message: err?.message || 'Upload failed.' });
                          } finally {
                            setUploading(false);
                          }
                        }}
                      />
                    </label>
                    <input
                      type="text"
                      className="h-10 min-w-[140px] flex-1 rounded-input border border-border bg-bg px-3 text-sm text-text"
                      value={draftText}
                      onChange={(e) => setDraftText(e.target.value)}
                      placeholder={draftFile ? `Attached: ${draftFile.name}` : 'Write a message…'}
                    />
                    <Button type="submit" size="sm" disabled={sending || uploading}>
                      <Send className="h-4 w-4" />
                    </Button>
                  </form>
                )}
              </>
            )}
          </Card>
        </div>
      )}

      {/* New Chat Modal */}
      <Modal open={newChatOpen} onClose={() => setNewChatOpen(false)} title="Start a Conversation">
        <div className="max-h-72 space-y-2 overflow-y-auto">
          {(contactsQ.data?.contacts || []).length === 0 ? (
            <p className="text-sm text-muted">No eligible direct contacts found.</p>
          ) : (
            (contactsQ.data?.contacts || []).map((c, i) => (
              <button
                key={`${c.userId}-${c.studentId || i}`}
                type="button"
                onClick={() => handleStartDirect(c)}
                className="flex w-full items-center justify-between rounded-input border border-border bg-bg px-3 py-2 text-left text-sm text-text hover:border-primary"
              >
                <span>
                  {c.name}{' '}
                  <span className="text-xs text-muted">
                    ({c.role}{c.studentName ? ` · re: ${c.studentName}` : ''})
                  </span>
                </span>
                <Badge variant="primary">Chat</Badge>
              </button>
            ))
          )}
        </div>
      </Modal>

      {/* Report Message Modal */}
      <Modal open={Boolean(reportTarget)} onClose={() => setReportTarget(null)} title="Report Message">
        <div className="space-y-3">
          <p className="text-xs text-muted">Only administrators review reports and reporter identity.</p>
          <Input label="Reason *" value={reportReason} onChange={(e) => setReportReason(e.target.value)} placeholder="Describe why this message should be reviewed" />
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setReportTarget(null)}>Cancel</Button>
            <Button variant="danger" onClick={handleReportSubmit}>Report</Button>
          </div>
        </div>
      </Modal>

      {/* Mute Student Modal */}
      <Modal open={muteOpen} onClose={() => setMuteOpen(false)} title="Mute or Unmute Student">
        <div className="space-y-3">
          <Input label="Student ID" value={muteStudentId} onChange={(e) => setMuteStudentId(e.target.value)} placeholder="Paste student ID" />
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => handleMuteToggle(false)}>Unmute</Button>
            <Button variant="danger" onClick={() => handleMuteToggle(true)}>Mute</Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
