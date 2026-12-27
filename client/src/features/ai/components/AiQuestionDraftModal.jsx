import { useState } from 'react';
import { Sparkles } from 'lucide-react';
import { Button, Input, Modal, Select, useToast } from '../../../components/ui/index.js';
import { useSubjectQuery } from '../../academics/api/useAcademics.js';
import { useGenerateAiQuestionsMutation } from '../api/useAiAndRevision.js';

export function AiQuestionDraftModal({ open, onClose, subjects = [] }) {
  const { toast } = useToast();
  const genMut = useGenerateAiQuestionsMutation();

  const [subjectId, setSubjectId] = useState('');
  const [topicIds, setTopicIds] = useState([]);
  const [type, setType] = useState('single');
  const [difficulty, setDifficulty] = useState('medium');
  const [count, setCount] = useState(5);

  const subjectDetailQ = useSubjectQuery(subjectId, { enabled: Boolean(open && subjectId) });
  const topics = [];
  for (const u of subjectDetailQ.data?.units || []) {
    if (u.status === 'retired') continue;
    for (const tp of u.topics || []) {
      if (tp.status === 'retired') continue;
      topics.push({ id: tp._id || tp.id, name: `${u.title} › ${tp.name}` });
    }
  }

  const toggleTopic = (tid) => {
    setTopicIds((prev) =>
      prev.includes(tid) ? prev.filter((x) => x !== tid) : prev.length < 5 ? [...prev, tid] : prev
    );
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!subjectId || !topicIds.length) {
      toast({ tone: 'error', message: 'Choose a subject and at least 1 topic.' });
      return;
    }
    try {
      const res = await genMut.mutateAsync({
        subjectId,
        topicIds,
        type,
        difficulty,
        count: Number(count),
      });
      toast({
        tone: 'success',
        title: 'AI drafts saved',
        message: `Saved ${res.savedCount} unapproved draft(s) (skipped ${res.skippedDuplicates} duplicates). Review before approving.`,
      });
      onClose();
    } catch (err) {
      toast({ tone: 'error', message: err?.message || 'Could not generate drafts.' });
    }
  };

  return (
    <Modal open={open} onClose={onClose} title="Generate Question Drafts with AI">
      <form onSubmit={handleSubmit} className="space-y-4">
        <p className="text-xs text-muted">
          Generated questions are saved <strong>unapproved</strong> and cannot enter any test,
          daily quiz, DPP, or revision quiz until you review and approve them.
        </p>
        <Select
          label="Subject"
          required
          value={subjectId}
          onChange={(e) => {
            setSubjectId(e.target.value);
            setTopicIds([]);
          }}
          options={[
            { value: '', label: 'Select subject' },
            ...subjects.map((s) => ({ value: s.id, label: s.name })),
          ]}
        />

        {subjectId && (
          <div className="space-y-1.5">
            <p className="text-sm font-medium text-text">Topics (pick 1–5)</p>
            <div className="max-h-40 overflow-y-auto flex flex-wrap gap-2 rounded-input border border-border bg-bg p-2">
              {topics.map((tp) => (
                <button
                  key={tp.id}
                  type="button"
                  onClick={() => toggleTopic(tp.id)}
                  className={`rounded-input border px-2 py-1 text-xs cursor-pointer ${
                    topicIds.includes(tp.id)
                      ? 'border-primary bg-primary/15 text-primary'
                      : 'border-border bg-surface text-muted'
                  }`}
                >
                  {tp.name}
                </button>
              ))}
              {!topics.length && <span className="text-xs text-muted">No active topics found.</span>}
            </div>
          </div>
        )}

        <div className="grid gap-3 sm:grid-cols-3">
          <Select
            label="Type"
            value={type}
            onChange={(e) => setType(e.target.value)}
            options={[
              { value: 'single', label: 'Single choice' },
              { value: 'multiple', label: 'Multiple choice' },
              { value: 'truefalse', label: 'True / False' },
            ]}
          />
          <Select
            label="Difficulty"
            value={difficulty}
            onChange={(e) => setDifficulty(e.target.value)}
            options={[
              { value: 'easy', label: 'Easy' },
              { value: 'medium', label: 'Medium' },
              { value: 'hard', label: 'Hard' },
            ]}
          />
          <Input
            label="Count (1–10)"
            type="number"
            min={1}
            max={10}
            value={count}
            onChange={(e) => setCount(e.target.value)}
          />
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" leftIcon={Sparkles} loading={genMut.isPending}>
            Generate Drafts
          </Button>
        </div>
      </form>
    </Modal>
  );
}
