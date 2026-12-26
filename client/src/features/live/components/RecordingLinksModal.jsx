import { useEffect, useState } from 'react';
import { ArrowDown, ArrowUp, Plus, Trash2, Video } from 'lucide-react';
import { Modal } from '../../../components/ui/Modal.jsx';
import { Button } from '../../../components/ui/Button.jsx';
import { Input } from '../../../components/ui/Input.jsx';
import { EmptyState } from '../../../components/ui/EmptyState.jsx';
import { Skeleton } from '../../../components/ui/Skeleton.jsx';
import { useRecordingLinks, useSaveRecordingLinks } from '../api/useLiveClass.js';

export function RecordingLinksModal({ open, onClose, lectureId, title = 'Recording Links' }) {
  const { data, isLoading, error } = useRecordingLinks(lectureId, { enabled: open });
  const saveMut = useSaveRecordingLinks();
  const [rows, setRows] = useState([]);
  const [formErr, setFormErr] = useState('');

  useEffect(() => {
    if (open && data) {
      setRows(
        (data.parts || []).map((p, idx) => ({
          key: p.id || `p-${idx}`,
          title: p.title || `Part ${idx + 1}`,
          url: `https://youtu.be/${p.youtubeId}`,
        }))
      );
      setFormErr('');
    }
  }, [open, data]);

  const addRow = () => {
    setRows((prev) => [
      ...prev,
      { key: `new-${Date.now()}-${prev.length}`, title: `Part ${prev.length + 1}`, url: '' },
    ]);
  };

  const moveRow = (idx, dir) => {
    const next = [...rows];
    const target = idx + dir;
    if (target < 0 || target >= next.length) return;
    [next[idx], next[target]] = [next[target], next[idx]];
    setRows(next);
  };

  const handleSave = async () => {
    setFormErr('');
    const cleaned = rows.map((r, idx) => ({
      title: r.title.trim() || `Part ${idx + 1}`,
      url: r.url.trim(),
    }));
    if (cleaned.some((r) => !r.url)) {
      setFormErr('Enter a YouTube link for every part or remove empty rows.');
      return;
    }
    try {
      await saveMut.mutateAsync({ lectureId, parts: cleaned });
      onClose();
    } catch (err) {
      setFormErr(err?.message || 'Could not save recording links.');
    }
  };

  return (
    <Modal open={open} onClose={onClose} title={title} size="lg">
      <div className="space-y-4">
        <div className="rounded-input border border-border bg-bg p-3 text-sm text-muted">
          Upload each recorded part to YouTube as <strong className="text-text">Unlisted</strong> with{' '}
          <strong className="text-text">embedding allowed</strong>, then paste the links below in order.
          This is separate from the live YouTube backup link.
        </div>

        {isLoading ? (
          <div className="space-y-2">
            <Skeleton className="h-12 w-full" />
            <Skeleton className="h-12 w-full" />
          </div>
        ) : error ? (
          <p className="text-sm text-danger">
            {error?.message || 'Could not load recording links.'}
          </p>
        ) : (
          <div className="space-y-3">
            {rows.length === 0 ? (
              <p className="rounded-input border border-border bg-surface p-3 text-sm text-muted">
                No recording links added yet. Students will see &quot;Recording not available yet&quot;.
              </p>
            ) : (
              rows.map((r, idx) => (
                <div
                  key={r.key}
                  className="space-y-2 rounded-input border border-border bg-surface p-3"
                >
                  <div className="grid gap-2 sm:grid-cols-3">
                    <Input
                      label={`Part ${idx + 1} title`}
                      value={r.title}
                      onChange={(e) =>
                        setRows((prev) =>
                          prev.map((x, i) => (i === idx ? { ...x, title: e.target.value } : x))
                        )
                      }
                    />
                    <div className="sm:col-span-2">
                      <Input
                        label="YouTube link"
                        placeholder="https://youtu.be/... or youtube.com/watch?v=..."
                        value={r.url}
                        onChange={(e) =>
                          setRows((prev) =>
                            prev.map((x, i) => (i === idx ? { ...x, url: e.target.value } : x))
                          )
                        }
                      />
                    </div>
                  </div>
                  <div className="flex justify-end gap-1">
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label="Move up"
                      disabled={idx === 0}
                      onClick={() => moveRow(idx, -1)}
                    >
                      <ArrowUp className="h-4 w-4" />
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label="Move down"
                      disabled={idx === rows.length - 1}
                      onClick={() => moveRow(idx, 1)}
                    >
                      <ArrowDown className="h-4 w-4" />
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label="Remove part"
                      onClick={() => setRows((prev) => prev.filter((_, i) => i !== idx))}
                    >
                      <Trash2 className="h-4 w-4 text-danger" />
                    </Button>
                  </div>
                </div>
              ))
            )}

            <Button size="sm" variant="outline" onClick={addRow}>
              <Plus className="h-4 w-4" /> Add Recording Part
            </Button>
          </div>
        )}

        {formErr && <p className="text-sm text-danger">{formErr}</p>}

        <div className="flex justify-end gap-2 border-t border-border pt-3">
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button loading={saveMut.isPending} onClick={handleSave}>
            Save Links
          </Button>
        </div>
      </div>
    </Modal>
  );
}

export function WatchRecordingModal({ open, onClose, lectureId, title = 'Class Recording' }) {
  const { data, isLoading, error } = useRecordingLinks(lectureId, { enabled: open });
  const [partIdx, setPartIdx] = useState(0);

  useEffect(() => {
    setPartIdx(0);
  }, [lectureId, open]);

  const parts = data?.parts || [];
  const activePart = parts[partIdx] || parts[0] || null;

  return (
    <Modal open={open} onClose={onClose} title={title} size="xl">
      <div className="space-y-4">
        {isLoading ? (
          <Skeleton className="aspect-video w-full rounded-input" />
        ) : error ? (
          <p className="text-sm text-danger">
            {error?.message || 'Unable to load this recording.'}
          </p>
        ) : parts.length === 0 ? (
          <EmptyState
            icon={Video}
            title="Recording not available yet"
            description="Your teacher has not added the recording link for this class yet."
          />
        ) : (
          <>
            <div className="overflow-hidden rounded-input border border-border bg-bg aspect-video">
              <iframe
                key={activePart.youtubeId}
                src={activePart.embedUrl}
                title={activePart.title}
                className="h-full w-full"
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                allowFullScreen
              />
            </div>

            {parts.length > 1 && (
              <div className="flex flex-wrap gap-2">
                {parts.map((p, idx) => (
                  <Button
                    key={p.id || p.youtubeId}
                    size="sm"
                    variant={idx === partIdx ? 'primary' : 'outline'}
                    onClick={() => setPartIdx(idx)}
                  >
                    {p.title || `Part ${idx + 1}`}
                  </Button>
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}
