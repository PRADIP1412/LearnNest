import { useRef, useState } from 'react';
import { FileText, Trash2, Upload } from 'lucide-react';
import { Button } from '../../../components/ui/Button.jsx';
import { uploadSignedStudyFile } from '../api/useStudy.js';

const MAX_BYTES = 10 * 1024 * 1024;
const MAX_FILES = 5;
const ALLOWED_MIME = [
  'application/pdf',
  'image/jpeg',
  'image/png',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
];

function fmtSize(bytes) {
  if (!bytes) return '';
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * Private multi-file uploader with per-file progress bars.
 * Keeps existing files and parent form intact if an upload fails (Addition #8).
 */
export function StudyFileUploader({
  purpose = 'study_file',
  value = [],
  onChange,
  disabled = false,
}) {
  const inputRef = useRef(null);
  const [uploads, setUploads] = useState([]); // [{ id, name, progress, error }]

  const handleFilesSelected = async (e) => {
    const picked = Array.from(e.target.files || []);
    e.target.value = '';
    if (!picked.length) return;

    const remainingSlots = MAX_FILES - value.length;
    if (picked.length > remainingSlots) {
      setUploads((prev) => [
        ...prev,
        {
          id: `err-${Date.now()}`,
          name: 'Selection',
          progress: 0,
          error: `Maximum ${MAX_FILES} files allowed per item (${remainingSlots} slot${remainingSlots === 1 ? '' : 's'} left).`,
        },
      ]);
      return;
    }

    let currentList = [...value];
    for (const file of picked) {
      const uid = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      if (!ALLOWED_MIME.includes(file.type)) {
        setUploads((prev) => [
          ...prev,
          { id: uid, name: file.name, progress: 0, error: 'Only PDF, JPG, PNG, DOCX, and PPTX files are allowed.' },
        ]);
        continue;
      }
      if (file.size > MAX_BYTES) {
        setUploads((prev) => [
          ...prev,
          { id: uid, name: file.name, progress: 0, error: 'File exceeds the 10 MB limit.' },
        ]);
        continue;
      }

      setUploads((prev) => [...prev, { id: uid, name: file.name, progress: 0, error: '' }]);
      try {
        const uploaded = await uploadSignedStudyFile({
          file,
          purpose,
          onProgress: (pct) => {
            setUploads((prev) => prev.map((u) => (u.id === uid ? { ...u, progress: pct } : u)));
          },
        });
        currentList = [...currentList, uploaded];
        onChange(currentList);
        setUploads((prev) => prev.filter((u) => u.id !== uid));
      } catch (err) {
        // Keep form & previously uploaded files intact!
        setUploads((prev) =>
          prev.map((u) =>
            u.id === uid
              ? { ...u, error: err?.message || 'Upload failed. Form preserved — please retry.' }
              : u
          )
        );
      }
    }
  };

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-sm font-medium text-text">
          Files ({value.length}/{MAX_FILES})
        </span>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={disabled || value.length >= MAX_FILES}
          onClick={() => inputRef.current?.click()}
        >
          <Upload className="h-4 w-4" /> Attach Files
        </Button>
        <input
          ref={inputRef}
          type="file"
          multiple
          accept=".pdf,.jpg,.jpeg,.png,.docx,.pptx"
          onChange={handleFilesSelected}
          className="hidden"
        />
      </div>
      <p className="text-xs text-muted">PDF, JPG, PNG, DOCX, or PPTX · max 10 MB each · max 5 files (verified privately on server).</p>

      {uploads.map((u) => (
        <div key={u.id} className="rounded-input border border-border bg-bg p-2.5 text-xs space-y-1">
          <div className="flex items-center justify-between gap-2">
            <span className="truncate font-medium text-text">{u.name}</span>
            {u.error ? (
              <button
                type="button"
                className="text-muted hover:text-text cursor-pointer"
                onClick={() => setUploads((prev) => prev.filter((x) => x.id !== u.id))}
              >
                Dismiss
              </button>
            ) : (
              <span className="text-muted">{u.progress}%</span>
            )}
          </div>
          {u.error ? (
            <p className="text-danger">{u.error}</p>
          ) : (
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-border">
              <div
                className="h-full bg-primary transition-all"
                style={{ width: `${u.progress}%` }}
              />
            </div>
          )}
        </div>
      ))}

      {value.length > 0 && (
        <ul className="space-y-1.5">
          {value.map((f, idx) => (
            <li
              key={f.publicId || `${f.name}-${idx}`}
              className="flex items-center justify-between gap-2 rounded-input border border-border bg-surface px-3 py-2 text-xs"
            >
              <div className="flex items-center gap-2 min-w-0">
                <FileText className="h-4 w-4 shrink-0 text-primary" />
                <span className="truncate font-medium text-text">{f.name}</span>
                {f.size ? <span className="shrink-0 text-muted">({fmtSize(f.size)})</span> : null}
              </div>
              {!disabled && (
                <button
                  type="button"
                  aria-label="Remove file"
                  className="shrink-0 text-muted hover:text-danger cursor-pointer"
                  onClick={() => onChange(value.filter((_, i) => i !== idx))}
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
