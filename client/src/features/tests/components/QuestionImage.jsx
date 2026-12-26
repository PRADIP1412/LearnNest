import { useCallback, useEffect, useState } from 'react';
import { apiClient } from '../../../lib/axios.js';

/**
 * Renders a private question image by fetching a fresh expiring signed URL.
 * Automatically refreshes ONCE on `onError` so images NEVER break during long tests!
 */
export function QuestionImage({ testId, questionId, alt = 'Question illustration', className = '' }) {
  const [url, setUrl] = useState('');
  const [retried, setRetried] = useState(false);
  const [failed, setFailed] = useState(false);

  const loadUrl = useCallback(async () => {
    if (!questionId) return;
    try {
      const path = testId
        ? `/tests/${testId}/questions/${questionId}/image`
        : `/questions/${questionId}/image`;
      const res = await apiClient.get(path);
      if (res?.data?.url) {
        setUrl(res.data.url);
        setFailed(false);
      } else {
        setFailed(true);
      }
    } catch {
      setFailed(true);
    }
  }, [testId, questionId]);

  useEffect(() => {
    setRetried(false);
    setUrl('');
    setFailed(false);
    loadUrl();
  }, [loadUrl]);

  if (failed) {
    return (
      <div className="rounded-input border border-border bg-bg p-3 text-sm text-muted">
        Image unavailable.{' '}
        <button
          type="button"
          className="font-medium text-primary underline"
          onClick={() => {
            setRetried(false);
            loadUrl();
          }}
        >
          Retry
        </button>
      </div>
    );
  }
  if (!url) return null;

  return (
    <img
      src={url}
      alt={alt}
      className={`max-h-72 w-auto max-w-full rounded-input border border-border object-contain ${className}`}
      onError={() => {
        if (!retried) {
          setRetried(true);
          loadUrl();
        } else {
          setFailed(true);
        }
      }}
    />
  );
}
