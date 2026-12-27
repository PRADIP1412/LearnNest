import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Bell, Check, CheckCheck } from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  PageHeader,
  Pagination,
  Skeleton,
} from '../../../components/ui/index.js';
import {
  useMarkAllNotificationsReadMutation,
  useMarkNotificationReadMutation,
  useNotificationsQuery,
} from '../api/useComms.js';
import { cn } from '../../../lib/cn.js';

function formatIST(ts) {
  if (!ts) return '';
  return new Date(ts).toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Asia/Kolkata',
  });
}

export default function NotificationsPage() {
  const navigate = useNavigate();
  const [page, setPage] = useState(1);
  const [unreadOnly, setUnreadOnly] = useState(false);

  const { data, isLoading, isError, error, refetch } = useNotificationsQuery({
    page,
    limit: 20,
    unreadOnly,
  });
  const markOne = useMarkNotificationReadMutation();
  const markAll = useMarkAllNotificationsReadMutation();

  const items = data?.items || [];
  const meta = data?.meta || { page: 1, totalPages: 1, unreadCount: 0, total: 0 };

  const handleClick = (n) => {
    if (!n.readAt) markOne.mutate(n.id);
    if (n.link) navigate(n.link);
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Notifications"
        description={
          meta.unreadCount > 0
            ? `${meta.unreadCount} unread notification${meta.unreadCount === 1 ? '' : 's'}.`
            : 'All notifications are caught up.'
        }
        actions={
          meta.unreadCount > 0 && (
            <Button
              variant="secondary"
              size="sm"
              leftIcon={CheckCheck}
              loading={markAll.isPending}
              onClick={() => markAll.mutate()}
            >
              Mark all read
            </Button>
          )
        }
      />

      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          variant={!unreadOnly ? 'primary' : 'secondary'}
          onClick={() => {
            setUnreadOnly(false);
            setPage(1);
          }}
        >
          All
        </Button>
        <Button
          size="sm"
          variant={unreadOnly ? 'primary' : 'secondary'}
          onClick={() => {
            setUnreadOnly(true);
            setPage(1);
          }}
        >
          Unread ({meta.unreadCount})
        </Button>
      </div>

      {isLoading ? (
        <div className="space-y-3">
          <Skeleton className="h-20 rounded-card" />
          <Skeleton className="h-20 rounded-card" />
          <Skeleton className="h-20 rounded-card" />
        </div>
      ) : isError ? (
        <ErrorState
          title="Could not load notifications"
          message={error?.message || 'Please try again.'}
          onRetry={refetch}
        />
      ) : items.length === 0 ? (
        <Card>
          <EmptyState
            icon={Bell}
            title={unreadOnly ? 'No unread notifications' : 'No notifications yet'}
            description="Alerts about classes, tests, fees, announcements, and replies appear here."
          />
        </Card>
      ) : (
        <Card className="divide-y divide-border p-0 overflow-hidden">
          {items.map((n) => (
            <div
              key={n.id}
              className={cn(
                'flex flex-col gap-2 p-4 sm:flex-row sm:items-center sm:justify-between',
                !n.readAt && 'bg-primary/6'
              )}
            >
              <button
                type="button"
                onClick={() => handleClick(n)}
                className="min-w-0 flex-1 text-left cursor-pointer"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-semibold text-text">{n.title}</span>
                  <Badge variant="neutral">{n.category}</Badge>
                  {!n.readAt && <Badge variant="primary">Unread</Badge>}
                </div>
                {n.body && <p className="mt-1 text-sm text-muted">{n.body}</p>}
                <p className="mt-1 text-xs text-muted">{formatIST(n.createdAt)}</p>
              </button>

              {!n.readAt && (
                <Button
                  size="sm"
                  variant="ghost"
                  leftIcon={Check}
                  onClick={() => markOne.mutate(n.id)}
                  loading={markOne.isPending}
                >
                  Mark read
                </Button>
              )}
            </div>
          ))}
        </Card>
      )}

      {meta.totalPages > 1 && (
        <Pagination page={meta.page} totalPages={meta.totalPages} onPageChange={setPage} />
      )}
    </div>
  );
}
