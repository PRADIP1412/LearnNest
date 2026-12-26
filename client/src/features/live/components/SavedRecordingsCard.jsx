import { useCallback, useEffect, useState } from 'react';
import { Download, HardDrive, Trash2 } from 'lucide-react';
import { Card } from '../../../components/ui/Card.jsx';
import { Button } from '../../../components/ui/Button.jsx';
import { Modal } from '../../../components/ui/Modal.jsx';
import { Badge } from '../../../components/ui/Badge.jsx';
import { useAuth } from '../../auth/api/AuthContext.jsx';
import {
  deleteRecordingPartForOwner,
  getRecordingBlobForOwner,
  listRecordingPartsForOwner,
  triggerBlobDownload,
} from '../utils/recordingStore.js';

function fmtMB(bytes) {
  return `${((bytes || 0) / (1024 * 1024)).toFixed(1)} MB`;
}

function fmtDur(sec) {
  const s = Math.max(0, Math.round(sec || 0));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}m ${String(r).padStart(2, '0')}s`;
}

/**
 * Shows locally saved IndexedDB recording parts strictly belonging to the logged-in teacher.
 * Survives logout and page crash; hidden from every other account on a shared computer.
 */
export function SavedRecordingsCard({ lectureId = null }) {
  const { user } = useAuth();
  const [parts, setParts] = useState([]);
  const [confirmDelete, setConfirmDelete] = useState(null);
  const [errorMsg, setErrorMsg] = useState('');

  const load = useCallback(async () => {
    if (!user?.id || user.role !== 'teacher') return;
    try {
      const list = await listRecordingPartsForOwner(user.id, lectureId);
      setParts(list);
    } catch {
      setParts([]);
    }
  }, [user?.id, user?.role, lectureId]);

  useEffect(() => {
    load();
  }, [load]);

  if (!user || user.role !== 'teacher' || parts.length === 0) return null;

  const handleDownload = async (partId) => {
    setErrorMsg('');
    try {
      const { meta, blob } = await getRecordingBlobForOwner(user.id, partId);
      triggerBlobDownload(blob, meta.filename || `recording-${partId}.webm`);
    } catch (err) {
      setErrorMsg(err?.message || 'Could not download recording.');
    }
  };

  const handleDelete = async () => {
    if (!confirmDelete) return;
    setErrorMsg('');
    try {
      await deleteRecordingPartForOwner(user.id, confirmDelete.partId);
      setConfirmDelete(null);
      await load();
    } catch (err) {
      setErrorMsg(err?.message || 'Could not delete recording.');
    }
  };

  return (
    <>
      <Card className="space-y-3 border-accent/40">
        <div className="flex items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 text-base font-semibold text-text">
            <HardDrive className="h-4 w-4 text-accent" />
            Saved Recordings on This Device
          </h2>
          <Badge variant="warning">{parts.length} part{parts.length === 1 ? '' : 's'}</Badge>
        </div>
        <p className="text-xs text-muted">
          Stored privately for your account only. Download and upload each part to YouTube as Unlisted (embedding allowed), then delete it here.
        </p>

        {errorMsg && <p className="text-sm text-danger">{errorMsg}</p>}

        <ul className="space-y-2">
          {parts.map((p) => (
            <li
              key={p.partId}
              className="flex flex-wrap items-center justify-between gap-2 rounded-input border border-border bg-bg p-3 text-sm"
            >
              <div className="min-w-0">
                <div className="truncate font-medium text-text">{p.filename}</div>
                <div className="text-xs text-muted">
                  {fmtDur(p.durationSec)} · {fmtMB(p.sizeBytes)} · {p.sourceKind === 'camera' ? 'Camera' : 'Screen'}
                  {!p.complete ? ' · Recovered after interruption' : ''}
                </div>
              </div>
              <div className="flex gap-2">
                <Button size="sm" variant="outline" onClick={() => handleDownload(p.partId)}>
                  <Download className="h-4 w-4" /> Download
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setConfirmDelete(p)}>
                  <Trash2 className="h-4 w-4 text-danger" />
                </Button>
              </div>
            </li>
          ))}
        </ul>
      </Card>

      <Modal
        open={Boolean(confirmDelete)}
        onClose={() => setConfirmDelete(null)}
        title="Delete saved recording?"
      >
        <div className="space-y-4">
          <p className="text-sm text-text">
            Are you sure you want to permanently delete{' '}
            <strong>{confirmDelete?.filename}</strong> from this browser? Download it first if you haven&apos;t uploaded it yet.
          </p>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setConfirmDelete(null)}>
              Cancel
            </Button>
            <Button variant="danger" onClick={handleDelete}>
              Delete Recording
            </Button>
          </div>
        </div>
      </Modal>
    </>
  );
}
