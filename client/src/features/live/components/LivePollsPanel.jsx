import { useState } from 'react';
import { BarChart3, Plus, X } from 'lucide-react';
import { Badge, Button, Card, Input, useToast } from '../../../components/ui/index.js';
import {
  useClosePoll,
  useCreatePoll,
  useLecturePolls,
  useVotePoll,
} from '../api/useRecordingsAndPolls.js';

export function LivePollsPanel({ lectureId, isTeacher, isStudent, isLive }) {
  const { toast } = useToast();
  const pollsQuery = useLecturePolls(lectureId, { enabled: Boolean(lectureId) });
  const createPoll = useCreatePoll(lectureId);
  const closePoll = useClosePoll(lectureId);
  const votePoll = useVotePoll(lectureId);

  const [showForm, setShowForm] = useState(false);
  const [question, setQuestion] = useState('');
  const [options, setOptions] = useState(['', '']);

  const polls = pollsQuery.data || [];
  const openPoll = polls.find((p) => p.isOpen) || null;
  const latestClosed = !openPoll && polls.length > 0 ? polls[polls.length - 1] : null;
  const visiblePolls = isTeacher ? polls : [openPoll, latestClosed].filter(Boolean);

  if (!isTeacher && visiblePolls.length === 0) return null;

  const handleCreate = async (e) => {
    e.preventDefault();
    const cleaned = options.map((o) => o.trim()).filter(Boolean);
    if (cleaned.length < 2 || cleaned.length > 6) {
      toast({ tone: 'error', title: 'Add 2 to 6 options' });
      return;
    }
    try {
      await createPoll.mutateAsync({ question: question.trim(), options: cleaned });
      setQuestion('');
      setOptions(['', '']);
      setShowForm(false);
      toast({ tone: 'success', title: 'Poll started' });
    } catch (err) {
      toast({ tone: 'error', title: 'Could not start poll', message: err?.message });
    }
  };

  const handleVote = async (pollId, option) => {
    try {
      await votePoll.mutateAsync({ pollId, option });
      toast({ tone: 'success', title: 'Vote submitted' });
    } catch (err) {
      toast({ tone: 'error', title: 'Could not vote', message: err?.message });
    }
  };

  return (
    <Card className="space-y-3 p-3 min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-1.5 text-sm font-semibold text-text">
          <BarChart3 className="h-4 w-4 text-primary" /> Live Polls
        </h2>
        {isTeacher && isLive && !openPoll && (
          <Button size="sm" variant="outline" onClick={() => setShowForm((v) => !v)}>
            {showForm ? <X className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
            {showForm ? 'Cancel' : 'New Poll'}
          </Button>
        )}
      </div>

      {isTeacher && showForm && !openPoll && (
        <form onSubmit={handleCreate} className="space-y-2 rounded-input border border-border bg-bg p-3">
          <Input
            label="Question"
            required
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder="Quick concept check..."
          />
          <div className="space-y-1.5">
            {options.map((opt, idx) => (
              <div key={idx} className="flex gap-1.5">
                <Input
                  placeholder={`Option ${idx + 1}`}
                  required
                  value={opt}
                  onChange={(e) =>
                    setOptions((prev) => prev.map((x, i) => (i === idx ? e.target.value : x)))
                  }
                />
                {options.length > 2 && (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => setOptions((prev) => prev.filter((_, i) => i !== idx))}
                  >
                    <X className="h-4 w-4" />
                  </Button>
                )}
              </div>
            ))}
            {options.length < 6 && (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => setOptions((prev) => [...prev, ''])}
              >
                <Plus className="h-3.5 w-3.5" /> Add Option
              </Button>
            )}
          </div>
          <Button type="submit" size="sm" loading={createPoll.isPending}>
            Launch Poll
          </Button>
        </form>
      )}

      {visiblePolls.length === 0 ? (
        <p className="text-xs text-muted">No polls yet in this class.</p>
      ) : (
        <div className="space-y-2.5">
          {visiblePolls.map((poll) => (
            <div key={poll.id} className="space-y-2 rounded-input border border-border bg-bg p-3 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-semibold text-text">{poll.question}</p>
                <div className="flex items-center gap-1.5">
                  <Badge variant={poll.isOpen ? 'success' : 'neutral'}>
                    {poll.isOpen ? 'Open' : 'Closed'}
                  </Badge>
                  {isTeacher && poll.isOpen && (
                    <Button
                      size="sm"
                      variant="danger"
                      loading={closePoll.isPending}
                      onClick={() => closePoll.mutate(poll.id)}
                    >
                      Close Poll
                    </Button>
                  )}
                </div>
              </div>

              <div className="space-y-1.5">
                {poll.options.map((opt) => {
                  const res = (poll.results || []).find((r) => r.option === opt);
                  const pct =
                    poll.totalVotes > 0 && res
                      ? Math.round((res.count / poll.totalVotes) * 100)
                      : 0;
                  const chosen = poll.myVote === opt;
                  return (
                    <div key={opt} className="space-y-1">
                      {isStudent && poll.isOpen && !poll.myVote ? (
                        <Button
                          size="sm"
                          variant="outline"
                          className="w-full justify-start"
                          loading={votePoll.isPending}
                          onClick={() => handleVote(poll.id, opt)}
                        >
                          {opt}
                        </Button>
                      ) : (
                        <div
                          className={`flex items-center justify-between rounded-input border px-2.5 py-1.5 text-xs ${
                            chosen ? 'border-primary bg-primary/10 text-primary font-semibold' : 'border-border bg-surface text-text'
                          }`}
                        >
                          <span>{opt}{chosen ? ' (Your vote)' : ''}</span>
                          {res && (
                            <span className="text-muted">
                              {res.count} ({pct}%)
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
              {isStudent && poll.isOpen && poll.myVote && (
                <p className="text-xs text-muted">Vote recorded. Results appear after the teacher closes the poll.</p>
              )}
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}
