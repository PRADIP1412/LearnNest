import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Flag,
  LayoutGrid,
  X,
} from 'lucide-react';
import { apiClient } from '../../../lib/axios.js';
import { Button } from '../../../components/ui/Button.jsx';
import { Card } from '../../../components/ui/Card.jsx';
import { Badge } from '../../../components/ui/Badge.jsx';
import { Modal } from '../../../components/ui/Modal.jsx';
import { Skeleton } from '../../../components/ui/Skeleton.jsx';
import { ErrorState } from '../../../components/ui/ErrorState.jsx';
import { useToast } from '../../../components/ui/Toast.jsx';
import { useStartAttempt, useSubmitAttempt } from '../api/useTests.js';
import { QuestionImage } from '../components/QuestionImage.jsx';

function formatCountdown(sec) {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

function isAnsweredEntry(q, st) {
  if (!st) return false;
  if (q.type === 'numerical') return Boolean(String(st.numericAnswer ?? '').trim());
  if (q.type === 'fillblank' || q.type === 'descriptive') return Boolean(String(st.textAnswer ?? '').trim());
  return Boolean(st.selected?.length);
}

export default function TestPlayerPage() {
  const { id: testId } = useParams();
  const navigate = useNavigate();
  const { toast } = useToast();
  const startMut = useStartAttempt();
  const submitMut = useSubmitAttempt();

  const [attempt, setAttempt] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [loading, setLoading] = useState(true);
  const [currentIdx, setCurrentIdx] = useState(0);
  const [answersMap, setAnswersMap] = useState({}); // { qid: { selected, numericAnswer, textAnswer, markedForReview } }
  const [saveState, setSaveState] = useState('saved'); // 'saved' | 'saving' | 'offline'
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [remainingSec, setRemainingSec] = useState(null);

  // Correction #2: store exact per-question clientSeq loaded from server on start/resume/2nd device!
  const seqRef = useRef({});
  const pendingRef = useRef({});
  const offsetMsRef = useRef(0); // serverNow - clientNow
  const flushingRef = useRef(false);
  const autoSubmittedRef = useRef(false);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setLoadError('');
    startMut
      .mutateAsync(testId)
      .then((att) => {
        if (!active) return;
        const serverMs = new Date(att.serverNow || Date.now()).getTime();
        offsetMsRef.current = serverMs - Date.now();
        setAttempt(att);

        const initAnswers = {};
        const initSeq = {};
        for (const q of att.questions || []) {
          initAnswers[q.questionId] = {
            selected: q.selected || [],
            numericAnswer: q.numericAnswer ?? '',
            textAnswer: q.textAnswer ?? '',
            markedForReview: Boolean(q.markedForReview),
          };
          initSeq[q.questionId] = Number(q.clientSeq || 0);
        }
        setAnswersMap(initAnswers);
        seqRef.current = initSeq;
        setLoading(false);
      })
      .catch((err) => {
        if (!active) return;
        setLoadError(err?.message || 'Could not start or resume test.');
        setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [testId]);

  const flushPending = useCallback(async () => {
    if (!attempt || attempt.status !== 'in_progress' || flushingRef.current) return;
    const entries = Object.values(pendingRef.current);
    if (!entries.length) return;
    flushingRef.current = true;
    setSaveState('saving');
    const snapshot = [...entries];
    try {
      await apiClient.patch(`/attempts/${attempt.id}`, { updates: snapshot });
      // Remove only entries whose sequence hasn't advanced while in flight
      for (const s of snapshot) {
        if (pendingRef.current[s.questionId]?.clientSeq === s.clientSeq) {
          delete pendingRef.current[s.questionId];
        }
      }
      setSaveState(Object.keys(pendingRef.current).length ? 'saving' : 'saved');
    } catch (err) {
      if (err?.code === 'DEADLINE_PASSED' || err?.code === 'ATTEMPT_CLOSED') {
        toast({ tone: 'error', message: err?.message || 'Time is up. Loading your result.' });
        pendingRef.current = {};
        try {
          const refreshed = await apiClient.get(`/attempts/${attempt.id}`);
          setAttempt(refreshed.data.attempt);
        } catch {
          // ignore
        }
      } else {
        setSaveState('offline');
      }
    } finally {
      flushingRef.current = false;
    }
  }, [attempt, toast]);

  // Debounced retry / reconnect flush
  useEffect(() => {
    if (!attempt || attempt.status !== 'in_progress') return undefined;
    const onOnline = () => flushPending();
    window.addEventListener('online', onOnline);
    const interval = setInterval(() => {
      if (Object.keys(pendingRef.current).length) flushPending();
    }, 3000);
    return () => {
      window.removeEventListener('online', onOnline);
      clearInterval(interval);
    };
  }, [attempt, flushPending]);

  // Server-synced countdown timer + auto-submit when 0
  useEffect(() => {
    if (!attempt || attempt.status !== 'in_progress' || !attempt.deadlineAt) return undefined;
    const tick = () => {
      const serverNowMs = Date.now() + offsetMsRef.current;
      const deadlineMs = new Date(attempt.deadlineAt).getTime();
      const left = Math.max(0, Math.ceil((deadlineMs - serverNowMs) / 1000));
      setRemainingSec(left);
      if (left === 0 && !autoSubmittedRef.current) {
        autoSubmittedRef.current = true;
        flushPending().finally(() => {
          submitMut
            .mutateAsync(attempt.id)
            .then((finalAtt) => {
              setAttempt(finalAtt);
              toast({ tone: 'success', message: 'Time ended. Your test was submitted.' });
            })
            .catch(() => {});
        });
      }
    };
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [attempt, flushPending, submitMut, toast]);

  const queueUpdate = useCallback(
    (questionId, nextState) => {
      const nextSeq = (seqRef.current[questionId] || 0) + 1;
      seqRef.current[questionId] = nextSeq;
      setAnswersMap((prev) => ({ ...prev, [questionId]: nextState }));
      const payload = {
        questionId,
        selected: nextState.selected || [],
        markedForReview: Boolean(nextState.markedForReview),
        clientSeq: nextSeq,
      };
      if (nextState.numericAnswer !== undefined) {
        payload.numericAnswer = String(nextState.numericAnswer).slice(0, 20);
      }
      if (nextState.textAnswer !== undefined) {
        payload.textAnswer = String(nextState.textAnswer);
      }
      pendingRef.current[questionId] = payload;
      setSaveState('saving');
      flushPending();
    },
    [flushPending]
  );

  const questions = attempt?.questions || [];
  const currentQ = questions[currentIdx] || null;
  const sections = attempt?.sections || [];

  const stats = useMemo(() => {
    let answered = 0;
    let marked = 0;
    for (const q of questions) {
      const st = answersMap[q.questionId];
      if (isAnsweredEntry(q, st)) answered += 1;
      if (st?.markedForReview) marked += 1;
    }
    return {
      total: questions.length,
      answered,
      unanswered: Math.max(0, questions.length - answered),
      marked,
    };
  }, [questions, answersMap]);

  const handleConfirmSubmit = async () => {
    if (!attempt) return;
    await flushPending();
    try {
      const finalAtt = await submitMut.mutateAsync(attempt.id);
      setConfirmOpen(false);
      setAttempt(finalAtt);
      toast({ tone: 'success', message: 'Test submitted successfully.' });
    } catch (err) {
      toast({ tone: 'error', message: err?.message || 'Could not submit test.' });
    }
  };

  if (loading) {
    return (
      <div className="mx-auto max-w-4xl space-y-4 py-6">
        <Skeleton className="h-12 w-full rounded-card" />
        <Skeleton className="h-72 w-full rounded-card" />
      </div>
    );
  }
  if (loadError) {
    return (
      <div className="mx-auto max-w-2xl py-6">
        <ErrorState message={loadError} onRetry={() => navigate('/student/tests')} />
      </div>
    );
  }
  if (!attempt) return null;

  // Completed / Auto-submitted Summary Screen
  if (attempt.status !== 'in_progress') {
    return (
      <div className="mx-auto max-w-xl py-8">
        <Card className="space-y-4 text-center">
          <CheckCircle2 className="mx-auto h-12 w-12 text-success" />
          <h1 className="font-heading text-2xl font-bold text-text">{attempt.testTitle}</h1>
          <div className="flex justify-center gap-2">
            <Badge variant="success">
              {attempt.status === 'auto_submitted' ? 'Auto-submitted' : 'Submitted'}
            </Badge>
            {attempt.isClosed && <Badge variant="primary">Closed · Review Available</Badge>}
          </div>
          <div className="rounded-input border border-border bg-bg p-4">
            <p className="text-sm text-muted">Your Score</p>
            <p className="mt-1 font-heading text-3xl font-bold text-text">
              {attempt.gradingStatus === 'pending'
                ? 'Marking pending'
                : attempt.notScored
                  ? 'Not scored'
                  : `${attempt.score} / ${attempt.effectiveMaxMarks}`}
            </p>
            {attempt.gradingStatus === 'pending' && (
              <p className="mt-1 text-xs text-muted">
                This test has descriptive answer(s). Your score will appear after your teacher marks them.
              </p>
            )}
            <p className="mt-1 text-sm text-muted">
              Answered {attempt.answeredCount} of {attempt.totalQuestions || stats.total} questions
            </p>
          </div>
          {!attempt.isClosed && (
            <p className="text-sm text-muted">
              Correct answers and explanations will unlock after the test closes.
            </p>
          )}
          <div className="flex flex-wrap justify-center gap-3 pt-2">
            {attempt.isClosed && (
              <Button onClick={() => navigate(`/tests/${attempt.testId}/review`)}>
                Review Answers
              </Button>
            )}
            <Button variant="secondary" onClick={() => navigate('/student/tests')}>
              Back to Tests
            </Button>
          </div>
        </Card>
      </div>
    );
  }

  const curAns = currentQ
    ? answersMap[currentQ.questionId] || { selected: [], numericAnswer: '', textAnswer: '', markedForReview: false }
    : { selected: [], numericAnswer: '', textAnswer: '', markedForReview: false };

  const currentSection = currentQ?.sectionId
    ? sections.find((s) => s.id === currentQ.sectionId)
    : null;

  const selectOption = (optId) => {
    if (!currentQ) return;
    let nextSelected;
    if (currentQ.type === 'multiple') {
      const set = new Set(curAns.selected);
      if (set.has(optId)) set.delete(optId);
      else set.add(optId);
      nextSelected = [...set];
    } else {
      nextSelected = [optId];
    }
    queueUpdate(currentQ.questionId, {
      ...curAns,
      selected: nextSelected,
      markedForReview: curAns.markedForReview,
    });
  };

  const renderPaletteButton = (q, idx) => {
    const st = answersMap[q.questionId];
    const isAns = isAnsweredEntry(q, st);
    const isMark = Boolean(st?.markedForReview);
    const isCur = idx === currentIdx;
    let style = 'border-border bg-bg text-text';
    let word = 'Not answered';
    if (isAns && isMark) {
      style = 'border-accent bg-accent/15 text-text';
      word = 'Answered & marked';
    } else if (isMark) {
      style = 'border-accent bg-bg text-accent';
      word = 'Marked for review';
    } else if (isAns) {
      style = 'border-success bg-success/15 text-text';
      word = 'Answered';
    }
    return (
      <button
        key={q.questionId}
        type="button"
        aria-label={`Question ${idx + 1}: ${word}`}
        onClick={() => {
          setCurrentIdx(idx);
          setPaletteOpen(false);
        }}
        className={`relative flex h-11 items-center justify-center rounded-input border text-sm font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${style} ${
          isCur ? 'ring-2 ring-primary' : ''
        }`}
      >
        {idx + 1}
        {isMark && <Flag className="absolute right-0.5 top-0.5 h-3 w-3 text-accent" />}
      </button>
    );
  };

  const renderPalette = () => {
    const grouped =
      sections.length > 0
        ? sections.map((sec) => ({
            id: sec.id,
            title: sec.title,
            totalMarks: sec.maxMarks,
            items: questions
              .map((q, idx) => ({ q, idx }))
              .filter(({ q }) => q.sectionId === sec.id),
          }))
        : [
            {
              id: 'all',
              title: '',
              totalMarks: null,
              items: questions.map((q, idx) => ({ q, idx })),
            },
          ];

    return (
      <div className="space-y-4">
        {grouped.map((g) => (
          <div key={g.id} className="space-y-2">
            {g.title && (
              <div className="flex items-center justify-between gap-2 text-xs font-semibold text-muted">
                <span className="truncate">{g.title}</span>
                {g.totalMarks != null && <span>{g.totalMarks}m</span>}
              </div>
            )}
            <div className="grid grid-cols-5 gap-2">
              {g.items.map(({ q, idx }) => renderPaletteButton(q, idx))}
            </div>
          </div>
        ))}
        <div className="space-y-1.5 border-t border-border pt-3 text-xs text-muted">
          <div className="flex items-center gap-2">
            <span className="inline-block h-3 w-3 rounded border border-success bg-success/15" />
            <span>Answered ({stats.answered})</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="inline-block h-3 w-3 rounded border border-border bg-bg" />
            <span>Not answered ({stats.unanswered})</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="inline-block h-3 w-3 rounded border border-accent bg-accent/15" />
            <span>Marked for review ({stats.marked})</span>
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="mx-auto max-w-5xl space-y-4 pb-24 lg:pb-6">
      {/* Top sticky bar */}
      <Card className="flex flex-wrap items-center justify-between gap-2 p-3 sm:p-4">
        <div className="min-w-0">
          <h1 className="truncate font-heading text-base font-bold text-text sm:text-lg">
            {attempt.testTitle}
          </h1>
          <p className="text-xs text-muted">
            {saveState === 'saved' && 'All changes saved'}
            {saveState === 'saving' && 'Saving…'}
            {saveState === 'offline' && 'Offline — will retry automatically'}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Badge variant={attempt.durationMin && remainingSec !== null && remainingSec <= 120 ? 'danger' : 'primary'}>
            <Clock className="mr-1 h-3.5 w-3.5" />
            {attempt.durationMin
              ? remainingSec !== null ? formatCountdown(remainingSec) : '--:--'
              : 'Untimed'}
          </Badge>
          <Button
            variant="secondary"
            size="sm"
            className="lg:hidden"
            onClick={() => setPaletteOpen(true)}
            aria-label="Open question palette"
          >
            <LayoutGrid className="h-4 w-4" />
            <span className="sr-only sm:not-sr-only">Palette</span>
          </Button>
          <Button size="sm" onClick={() => setConfirmOpen(true)}>
            Submit
          </Button>
        </div>
      </Card>

      <div className="grid gap-4 lg:grid-cols-[1fr_260px]">
        {/* One-question-per-screen card */}
        {currentQ && (
          <Card className="flex min-h-[360px] flex-col justify-between gap-6">
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
                <div className="min-w-0">
                  {currentSection && (
                    <p className="truncate text-xs font-medium text-primary">
                      {currentSection.title} · {currentSection.maxMarks} marks
                    </p>
                  )}
                  <span className="text-sm font-semibold text-text">
                    Question {currentIdx + 1} of {questions.length}
                  </span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <Badge variant="neutral">
                    {currentQ.type === 'multiple'
                      ? 'Multiple choice'
                      : currentQ.type === 'truefalse'
                        ? 'True / False'
                        : currentQ.type === 'numerical'
                          ? 'Numerical'
                          : currentQ.type === 'fillblank'
                            ? 'Fill in the blank'
                            : currentQ.type === 'descriptive'
                              ? 'Descriptive'
                              : 'Single choice'}
                  </Badge>
                  <Badge variant="success">+{currentQ.marks}</Badge>
                  {attempt.negativeMarks > 0 && currentQ.type !== 'descriptive' && (
                    <Badge variant="danger">
                      -{Math.min(currentQ.marks, attempt.negativeMarks)}
                    </Badge>
                  )}
                </div>
              </div>

              <p className="whitespace-pre-wrap text-base font-medium leading-relaxed text-text">
                {currentQ.text}
              </p>

              {currentQ.hasImage && (
                <QuestionImage testId={attempt.testId} questionId={currentQ.questionId} />
              )}

              {currentQ.type === 'numerical' ? (
                <div className="space-y-2 pt-1">
                  <label htmlFor="num-ans-input" className="block text-sm font-medium text-text">
                    Enter your numerical answer
                  </label>
                  <input
                    id="num-ans-input"
                    type="text"
                    inputMode="decimal"
                    maxLength={20}
                    value={curAns.numericAnswer ?? ''}
                    placeholder="e.g. -12.5"
                    onChange={(e) =>
                      queueUpdate(currentQ.questionId, {
                        ...curAns,
                        numericAnswer: e.target.value,
                      })
                    }
                    className="h-11 w-full max-w-xs rounded-input border border-border bg-bg px-3 text-base text-text focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/30"
                  />
                  <p className="text-xs text-muted">
                    {currentQ.formatHint ||
                      'Digits, optional leading minus, optional decimal point (up to 6 decimal places, max 20 characters).'}
                  </p>
                </div>
              ) : currentQ.type === 'fillblank' ? (
                <div className="space-y-2 pt-1">
                  <label htmlFor="fill-ans-input" className="block text-sm font-medium text-text">
                    Fill in the blank
                  </label>
                  <input
                    id="fill-ans-input"
                    type="text"
                    maxLength={200}
                    value={curAns.textAnswer ?? ''}
                    placeholder="Type your answer…"
                    onChange={(e) =>
                      queueUpdate(currentQ.questionId, {
                        ...curAns,
                        textAnswer: e.target.value,
                      })
                    }
                    className="h-11 w-full rounded-input border border-border bg-bg px-3 text-base text-text focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/30"
                  />
                  <p className="text-xs text-muted">
                    Extra spaces around or between words are ignored.
                  </p>
                </div>
              ) : currentQ.type === 'descriptive' ? (
                <div className="space-y-2 pt-1">
                  <label htmlFor="desc-ans-input" className="block text-sm font-medium text-text">
                    Write your answer (plain text, marked by your teacher after the test closes)
                  </label>
                  <textarea
                    id="desc-ans-input"
                    rows={6}
                    maxLength={currentQ.maxLength || 2000}
                    value={curAns.textAnswer ?? ''}
                    placeholder="Write your answer clearly…"
                    onChange={(e) =>
                      queueUpdate(currentQ.questionId, {
                        ...curAns,
                        textAnswer: e.target.value,
                      })
                    }
                    className="w-full rounded-input border border-border bg-bg p-3 text-base text-text focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/30"
                  />
                  <div className="flex items-center justify-between text-xs text-muted">
                    <span>No negative marks for descriptive questions.</span>
                    <span className="tabular-nums">
                      {(curAns.textAnswer || '').length} / {currentQ.maxLength || 2000}
                    </span>
                  </div>
                </div>
              ) : (
                <div className="space-y-2.5 pt-1">
                  {currentQ.options.map((opt, oi) => {
                    const chosen = curAns.selected.includes(opt.id);
                    const letter = String.fromCharCode(65 + oi);
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => selectOption(opt.id)}
                        className={`flex w-full items-start gap-3 rounded-input border p-3.5 text-left text-sm transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary sm:text-base ${
                          chosen
                            ? 'border-primary bg-primary/10 text-text'
                            : 'border-border bg-bg text-text hover:border-primary/60'
                        }`}
                      >
                        <span
                          className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-xs font-bold ${
                            chosen
                              ? 'border-primary bg-primary text-on-primary'
                              : 'border-border text-muted'
                          }`}
                        >
                          {letter}
                        </span>
                        <span className="flex-1 pt-0.5">{opt.text}</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Bottom action bar */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-4">
              <div className="flex flex-wrap gap-2">
                <Button
                  variant={curAns.markedForReview ? 'primary' : 'secondary'}
                  size="sm"
                  onClick={() =>
                    queueUpdate(currentQ.questionId, {
                      ...curAns,
                      markedForReview: !curAns.markedForReview,
                    })
                  }
                >
                  <Flag className="h-4 w-4" />
                  {curAns.markedForReview ? 'Marked' : 'Mark for review'}
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={!isAnsweredEntry(currentQ, curAns)}
                  onClick={() =>
                    queueUpdate(currentQ.questionId, {
                      selected: [],
                      numericAnswer: '',
                      textAnswer: '',
                      markedForReview: curAns.markedForReview,
                    })
                  }
                >
                  Clear
                </Button>
              </div>
              <div className="flex gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={currentIdx === 0}
                  onClick={() => setCurrentIdx((i) => Math.max(0, i - 1))}
                >
                  <ChevronLeft className="h-4 w-4" /> Prev
                </Button>
                <Button
                  size="sm"
                  disabled={currentIdx >= questions.length - 1}
                  onClick={() => setCurrentIdx((i) => Math.min(questions.length - 1, i + 1))}
                >
                  Next <ChevronRight className="h-4 w-4" />
                </Button>
              </div>
            </div>
          </Card>
        )}

        {/* Desktop palette */}
        <Card className="hidden h-fit lg:block">
          <h2 className="mb-3 font-heading text-sm font-semibold text-text">Questions</h2>
          {renderPalette()}
        </Card>
      </div>

      {/* Mobile palette drawer */}
      {paletteOpen && (
        <div className="fixed inset-0 z-50 flex justify-end bg-text/40 lg:hidden">
          <div className="h-full w-72 max-w-[85vw] overflow-y-auto border-l border-border bg-surface p-4">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="font-heading text-base font-semibold text-text">Questions</h2>
              <button
                type="button"
                aria-label="Close palette"
                onClick={() => setPaletteOpen(false)}
                className="rounded-input p-1 text-muted hover:text-text"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            {renderPalette()}
          </div>
        </div>
      )}

      {/* Submit confirmation modal */}
      <Modal
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        title="Submit Test?"
      >
        <div className="space-y-4">
          <p className="text-sm text-muted">
            Once submitted, you cannot change your answers.
          </p>
          <div className="grid grid-cols-3 gap-2 text-center">
            <div className="rounded-input border border-border bg-bg p-3">
              <p className="font-heading text-xl font-bold text-success">{stats.answered}</p>
              <p className="text-xs text-muted">Answered</p>
            </div>
            <div className="rounded-input border border-border bg-bg p-3">
              <p className="font-heading text-xl font-bold text-text">{stats.unanswered}</p>
              <p className="text-xs text-muted">Unanswered</p>
            </div>
            <div className="rounded-input border border-border bg-bg p-3">
              <p className="font-heading text-xl font-bold text-accent">{stats.marked}</p>
              <p className="text-xs text-muted">Marked</p>
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" onClick={() => setConfirmOpen(false)}>
              Keep Working
            </Button>
            <Button disabled={submitMut.isPending} onClick={handleConfirmSubmit}>
              {submitMut.isPending ? 'Submitting…' : 'Confirm Submit'}
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
