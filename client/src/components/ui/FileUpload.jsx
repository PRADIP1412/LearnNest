import { useId, useRef, useState } from 'react';
import { UploadCloud, FileText, X } from 'lucide-react';
import { cn } from '../../lib/cn.js';

function formatBytes(bytes) {
  if (!bytes) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function FileUpload({
  label,
  hint,
  error,
  accept,
  multiple = false,
  maxSizeMb,
  onFilesChange,
  className,
  disabled = false,
}) {
  const inputId = useId();
  const inputRef = useRef(null);
  const [files, setFiles] = useState([]);
  const [isDragging, setIsDragging] = useState(false);
  const [localError, setLocalError] = useState('');

  const handleSelection = (fileList) => {
    const selected = Array.from(fileList || []);
    if (!selected.length) return;

    if (maxSizeMb) {
      const limitBytes = maxSizeMb * 1024 * 1024;
      const oversize = selected.find((f) => f.size > limitBytes);
      if (oversize) {
        setLocalError(`${oversize.name} exceeds the ${maxSizeMb} MB limit.`);
        return;
      }
    }

    setLocalError('');
    const next = multiple ? [...files, ...selected] : selected.slice(0, 1);
    setFiles(next);
    onFilesChange?.(next);
  };

  const removeFile = (index) => {
    const next = files.filter((_, i) => i !== index);
    setFiles(next);
    onFilesChange?.(next);
    if (inputRef.current) inputRef.current.value = '';
  };

  const activeError = error || localError;

  return (
    <div className={cn('w-full space-y-1.5', className)}>
      {label && (
        <label htmlFor={inputId} className="block text-sm font-medium text-text">
          {label}
        </label>
      )}
      <div
        role="button"
        tabIndex={disabled ? -1 : 0}
        aria-disabled={disabled}
        onClick={() => !disabled && inputRef.current?.click()}
        onKeyDown={(e) => {
          if (!disabled && (e.key === 'Enter' || e.key === ' ')) {
            e.preventDefault();
            inputRef.current?.click();
          }
        }}
        onDragOver={(e) => {
          e.preventDefault();
          if (!disabled) setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setIsDragging(false);
          if (!disabled) handleSelection(e.dataTransfer.files);
        }}
        className={cn(
          'flex flex-col items-center justify-center rounded-input border border-dashed px-4 py-6 text-center transition-colors cursor-pointer',
          activeError
            ? 'border-danger bg-danger/5'
            : isDragging
              ? 'border-primary bg-primary/5'
              : 'border-border bg-surface hover:border-primary/60',
          disabled && 'opacity-55 cursor-not-allowed'
        )}
      >
        <UploadCloud className="mb-2 h-6 w-6 text-primary" aria-hidden="true" />
        <p className="text-sm font-medium text-text">
          Click to browse or drag and drop
        </p>
        <p className="mt-1 text-xs text-muted">
          {hint || (accept ? `Accepted: ${accept}` : 'Select a file to upload')}
          {maxSizeMb ? ` · Max ${maxSizeMb} MB` : ''}
        </p>
        <input
          ref={inputRef}
          id={inputId}
          type="file"
          accept={accept}
          multiple={multiple}
          disabled={disabled}
          className="sr-only"
          onChange={(e) => handleSelection(e.target.files)}
        />
      </div>

      {activeError && (
        <p role="alert" className="text-xs font-medium text-danger">
          {activeError}
        </p>
      )}

      {files.length > 0 && (
        <ul className="space-y-1.5 pt-1">
          {files.map((file, index) => (
            <li
              key={`${file.name}-${file.size}-${index}`}
              className="flex items-center justify-between gap-2 rounded-input border border-border bg-surface px-3 py-2 text-sm"
            >
              <span className="flex min-w-0 items-center gap-2 text-text">
                <FileText className="h-4 w-4 shrink-0 text-muted" aria-hidden="true" />
                <span className="truncate">{file.name}</span>
                <span className="shrink-0 text-xs text-muted">
                  ({formatBytes(file.size)})
                </span>
              </span>
              <button
                type="button"
                aria-label={`Remove ${file.name}`}
                onClick={(e) => {
                  e.stopPropagation();
                  removeFile(index);
                }}
                className="rounded p-1 text-muted hover:bg-bg hover:text-danger cursor-pointer"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
