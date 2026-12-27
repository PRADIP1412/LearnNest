import { useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertCircle, HelpCircle, Send, ShieldAlert, Sparkles } from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  PageHeader,
  Skeleton,
  Textarea,
} from '../../../components/ui/index.js';
import { useAiChatMutation, useAiStatusQuery } from '../api/useAiAndRevision.js';

export default function AiTutorPage() {
  const { data: status, isLoading } = useAiStatusQuery();
  const chatMut = useAiChatMutation();

  const [subjectName, setSubjectName] = useState('');
  const [topicName, setTopicName] = useState('');
  const [input, setInput] = useState('');
  const [messages, setMessages] = useState([]);
  const [errorMsg, setErrorMsg] = useState('');

  if (isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-10 w-56" />
        <Skeleton className="h-64 rounded-card" />
      </div>
    );
  }

  // Hidden completely when admin turns AI OFF (defaults to OFF)
  if (!status?.enabled) {
    return (
      <Card>
        <p className="text-sm text-muted">
          AI study tutor is currently unavailable. Please use{' '}
          <Link to="/student/doubts" className="font-medium text-primary hover:underline">
            Doubts
          </Link>{' '}
          to ask your teacher directly.
        </p>
      </Card>
    );
  }

  if (status.ageStatus !== 'ok') {
    return (
      <div className="space-y-6">
        <PageHeader title="AI Study Tutor" description="Available only for learners aged 18+." />
        <Card className="border-accent/40 bg-accent/10 space-y-2">
          <div className="flex items-start gap-2.5">
            <ShieldAlert className="h-5 w-5 text-accent shrink-0 mt-0.5" aria-hidden="true" />
            <div className="space-y-1">
              <p className="text-sm font-semibold text-text">Age Restriction (18+ Only)</p>
              <p className="text-sm text-muted">
                {status.ageStatus === 'missing_dob'
                  ? 'Your date of birth is not on file yet. Ask your administrator to update it before using AI study chat.'
                  : 'AI study chat is not available for learners under 18. Please ask your teacher in Doubts.'}
              </p>
              <Link
                to="/student/doubts"
                className="inline-block pt-1 text-sm font-medium text-primary hover:underline"
              >
                Open Doubts
              </Link>
            </div>
          </div>
        </Card>
      </div>
    );
  }

  if (status.blockedDuringTest) {
    return (
      <div className="space-y-6">
        <PageHeader title="AI Study Tutor" description="Study topics only." />
        <Card className="border-danger/40 bg-danger/8">
          <div className="flex items-start gap-2.5">
            <AlertCircle className="h-5 w-5 text-danger shrink-0 mt-0.5" aria-hidden="true" />
            <p className="text-sm text-text">
              AI study chat is blocked while you have an active test in progress. Finish and submit
              your test first.
            </p>
          </div>
        </Card>
      </div>
    );
  }

  const handleSend = async (e) => {
    e.preventDefault();
    const text = input.trim();
    if (!text) return;
    setErrorMsg('');

    const history = messages.slice(-8).map((m) => ({ role: m.role, text: m.text }));
    const nextUserMsg = { role: 'user', text };
    setMessages((prev) => [...prev, nextUserMsg]);
    setInput('');

    try {
      const res = await chatMut.mutateAsync({
        message: text,
        history,
        subjectName: subjectName.trim() || undefined,
        topicName: topicName.trim() || undefined,
      });
      setMessages((prev) => [
        ...prev,
        {
          role: 'assistant',
          text: res.reply,
          distress: Boolean(res.distressDetected),
          askedText: text,
        },
      ]);
    } catch (err) {
      setErrorMsg(err?.message || 'Could not reach AI tutor.');
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="AI Study Tutor"
        description="Ask study questions only. No names, IDs, or contact details are ever sent."
      />

      <Card className="border-accent/30 bg-accent/8 py-2.5 px-3.5 text-xs text-text">
        <strong>Note:</strong> AI answers may be wrong. Always double-check with your notes,
        textbook, or teacher.
      </Card>

      <div className="grid gap-3 sm:grid-cols-2">
        <input
          type="text"
          value={subjectName}
          onChange={(e) => setSubjectName(e.target.value)}
          placeholder="Subject (optional, e.g. Physics)"
          className="h-10 rounded-input border border-border bg-surface px-3 text-sm text-text"
        />
        <input
          type="text"
          value={topicName}
          onChange={(e) => setTopicName(e.target.value)}
          placeholder="Topic (optional, e.g. Newton's Laws)"
          className="h-10 rounded-input border border-border bg-surface px-3 text-sm text-text"
        />
      </div>

      <Card className="min-h-[260px] max-h-[420px] overflow-y-auto space-y-3">
        {messages.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-12 text-center text-muted gap-2">
            <Sparkles className="h-6 w-6 text-primary" aria-hidden="true" />
            <p className="text-sm">Ask any concept question to start revising.</p>
          </div>
        ) : (
          messages.map((m, idx) => (
            <div
              key={idx}
              className={`rounded-card p-3 text-sm ${
                m.role === 'user'
                  ? 'ml-auto max-w-[85%] bg-primary text-on-primary'
                  : m.distress
                    ? 'mr-auto max-w-[92%] border border-accent/50 bg-accent/12 text-text'
                    : 'mr-auto max-w-[92%] border border-border bg-bg text-text'
              }`}
            >
              {/* Safe plain-text rendering — zero HTML injection */}
              <p className="whitespace-pre-wrap">{m.text}</p>
              {m.role === 'assistant' && !m.distress && (
                <div className="mt-2 flex items-center justify-between gap-2 pt-2 border-t border-border/60">
                  <Badge variant="neutral">May be wrong</Badge>
                  <Link
                    to={`/student/doubts?ask=1&title=${encodeURIComponent(
                      (m.askedText || 'Study question').slice(0, 120)
                    )}`}
                    className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
                  >
                    <HelpCircle className="h-3.5 w-3.5" aria-hidden="true" />
                    Ask teacher
                  </Link>
                </div>
              )}
            </div>
          ))
        )}
      </Card>

      {errorMsg && (
        <p role="alert" className="rounded-input border border-danger/40 bg-danger/8 px-3 py-2 text-sm text-danger">
          {errorMsg}
        </p>
      )}

      <form onSubmit={handleSend} className="flex flex-col gap-2 sm:flex-row sm:items-end">
        <div className="flex-1">
          <Textarea
            rows={2}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Ask a study question..."
            maxLength={1500}
          />
        </div>
        <Button type="submit" leftIcon={Send} loading={chatMut.isPending}>
          Ask
        </Button>
      </form>
    </div>
  );
}
