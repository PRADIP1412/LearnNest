import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { Bell, CheckCheck } from 'lucide-react';
import { connectSocket } from '../../../lib/socket.js';
import {
  useMarkAllNotificationsReadMutation,
  useMarkNotificationReadMutation,
  useNotificationsQuery,
  useUnreadCountQuery,
} from '../api/useComms.js';
import { cn } from '../../../lib/cn.js';

function formatShortTime(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Asia/Kolkata',
  });
}

export function NotificationBell() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const boxRef = useRef(null);

  const { data: unreadCount = 0 } = useUnreadCountQuery();
  const { data: preview } = useNotificationsQuery({ page: 1, limit: 6, enabled: open });
  const markOne = useMarkNotificationReadMutation();
  const markAll = useMarkAllNotificationsReadMutation();

  // Real-time Socket.IO `notification:new` listener
  useEffect(() => {
    const socket = connectSocket();
    const handleNew = (payload) => {
      if (typeof payload?.unreadCount === 'number') {
        qc.setQueryData(['notifications', 'unread-count'], payload.unreadCount);
      } else {
        qc.invalidateQueries({ queryKey: ['notifications', 'unread-count'] });
      }
      qc.invalidateQueries({ queryKey: ['notifications', 'list'] });
    };
    socket.on('notification:new', handleNew);
    return () => {
      socket.off('notification:new', handleNew);
    };
  }, [qc]);

  // Close popover on outside click
  useEffect(() => {
    if (!open) return;
    const onDown = (e) => {
      if (boxRef.current && !boxRef.current.contains(e.target)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  const handleOpenItem = async (item) => {
    setOpen(false);
    if (!item.readAt) {
      markOne.mutate(item.id);
    }
    if (item.link) {
      navigate(item.link);
    } else {
      navigate('/notifications');
    }
  };

  return (
    <div ref={boxRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label={unreadCount > 0 ? `Notifications (${unreadCount} unread)` : 'Notifications'}
        className="relative inline-flex h-10 w-10 items-center justify-center rounded-input border border-border bg-bg text-text hover:border-primary/60 transition-colors cursor-pointer"
      >
        <Bell className="h-4.5 w-4.5" aria-hidden="true" />
        {unreadCount > 0 && (
          <span className="absolute -right-1 -top-1 inline-flex min-w-[18px] h-[18px] items-center justify-center rounded-full bg-danger px-1 text-[10px] font-bold text-on-primary">
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Recent notifications"
          className="fixed right-3 top-[68px] z-50 w-[min(340px,calc(100vw-24px))] rounded-card border border-border bg-surface shadow-lg sm:absolute sm:right-0 sm:top-12 sm:w-80"
        >
          <div className="flex items-center justify-between border-b border-border px-3.5 py-2.5">
            <span className="text-sm font-semibold text-text">Notifications</span>
            {unreadCount > 0 && (
              <button
                type="button"
                onClick={() => markAll.mutate()}
                disabled={markAll.isPending}
                className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline cursor-pointer"
              >
                <CheckCheck className="h-3.5 w-3.5" aria-hidden="true" />
                Mark all read
              </button>
            )}
          </div>

          <div className="max-h-80 overflow-y-auto divide-y divide-border">
            {!preview?.items?.length ? (
              <p className="px-4 py-8 text-center text-sm text-muted">
                You are all caught up.
              </p>
            ) : (
              preview.items.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleOpenItem(item)}
                  className={cn(
                    'flex w-full flex-col gap-0.5 px-3.5 py-2.5 text-left hover:bg-bg transition-colors cursor-pointer',
                    !item.readAt && 'bg-primary/6'
                  )}
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="text-sm font-medium text-text line-clamp-1">
                      {item.title}
                    </span>
                    {!item.readAt && (
                      <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-primary" aria-hidden="true" />
                    )}
                  </div>
                  {item.body && (
                    <span className="text-xs text-muted line-clamp-2">{item.body}</span>
                  )}
                  <span className="text-[11px] text-muted">{formatShortTime(item.createdAt)}</span>
                </button>
              ))
            )}
          </div>

          <div className="border-t border-border px-3.5 py-2 text-center">
            <Link
              to="/notifications"
              onClick={() => setOpen(false)}
              className="text-xs font-semibold text-primary hover:underline"
            >
              View all notifications
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}
