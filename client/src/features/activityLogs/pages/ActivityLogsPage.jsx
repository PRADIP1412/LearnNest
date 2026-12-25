import { useState } from 'react';
import { History, Eye } from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  Drawer,
  EmptyState,
  ErrorState,
  PageHeader,
  Pagination,
  Select,
  Skeleton,
  Table,
} from '../../../components/ui/index.js';
import { useActivityLogsQuery } from '../../users/api/useUsers.js';

function formatTimestampIST(value) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  }).format(date);
}

const ACTION_VARIANT = {
  'user.create': 'success',
  'user.update': 'primary',
  'user.activate': 'success',
  'user.deactivate': 'danger',
  'user.reset_password': 'accent',
};

export default function ActivityLogsPage() {
  const [page, setPage] = useState(1);
  const [action, setAction] = useState('');
  const [selectedLog, setSelectedLog] = useState(null);

  const query = useActivityLogsQuery({
    page,
    limit: 20,
    action: action || undefined,
  });

  const logs = query.data?.logs || [];
  const meta = query.data?.meta;

  const columns = [
    {
      key: 'createdAt',
      label: 'Time (IST)',
      render: (log) => (
        <span className="text-sm text-muted whitespace-nowrap">
          {formatTimestampIST(log.createdAt)}
        </span>
      ),
    },
    {
      key: 'actor',
      label: 'Actor',
      render: (log) => (
        <div className="text-sm">
          <p className="font-medium text-text">{log.actor?.name || 'System'}</p>
          <p className="text-xs text-muted">
            {log.actor?.username ? `@${log.actor.username}` : ''}
          </p>
        </div>
      ),
    },
    {
      key: 'action',
      label: 'Action',
      render: (log) => (
        <Badge variant={ACTION_VARIANT[log.action] || 'neutral'}>{log.action}</Badge>
      ),
    },
    {
      key: 'entity',
      label: 'Target',
      render: (log) => (
        <span className="text-xs font-mono text-muted">
          {log.entity}:{String(log.entityId).slice(-6)}
        </span>
      ),
    },
    {
      key: 'details',
      label: 'Changes',
      align: 'right',
      render: (log) => (
        <Button
          size="sm"
          variant="secondary"
          leftIcon={Eye}
          onClick={() => setSelectedLog(log)}
        >
          Inspect
        </Button>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Activity Logs"
        description="Read-only audit trail showing only changed fields. Passwords, tokens, and document links are never logged."
      />

      <Card padding="none">
        <div className="grid gap-3 border-b border-border p-4 sm:max-w-xs sm:px-5">
          <Select
            label="Filter by action"
            value={action}
            onChange={(e) => {
              setAction(e.target.value);
              setPage(1);
            }}
            options={[
              { value: '', label: 'All actions' },
              { value: 'user.create', label: 'user.create' },
              { value: 'user.update', label: 'user.update' },
              { value: 'user.activate', label: 'user.activate' },
              { value: 'user.deactivate', label: 'user.deactivate' },
              { value: 'user.reset_password', label: 'user.reset_password' },
            ]}
          />
        </div>

        <div className="p-4 sm:p-5 space-y-4">
          {query.isPending ? (
            <div className="space-y-3">
              <Skeleton className="h-12 rounded-card" />
              <Skeleton className="h-12 rounded-card" />
              <Skeleton className="h-12 rounded-card" />
            </div>
          ) : query.isError ? (
            <ErrorState
              title="Could not load activity logs"
              message={query.error?.message}
              onRetry={() => query.refetch()}
            />
          ) : logs.length === 0 ? (
            <EmptyState
              icon={History}
              title="No activity recorded yet"
              description="Important account and system changes will appear here."
            />
          ) : (
            <>
              <Table caption="Activity logs" columns={columns} rows={logs} />
              {meta && (
                <Pagination
                  page={meta.page}
                  totalPages={meta.totalPages}
                  total={meta.total}
                  onPageChange={setPage}
                />
              )}
            </>
          )}
        </div>
      </Card>

      <Drawer
        open={Boolean(selectedLog)}
        onClose={() => setSelectedLog(null)}
        title={selectedLog ? selectedLog.action : 'Log Details'}
      >
        {selectedLog && (
          <div className="space-y-4 text-sm">
            <div className="space-y-1">
              <p className="text-xs font-semibold uppercase text-muted">Actor</p>
              <p className="text-text font-medium">
                {selectedLog.actor?.name || 'System'}{' '}
                {selectedLog.actor?.username ? `(@${selectedLog.actor.username})` : ''}
              </p>
            </div>
            <div className="space-y-1">
              <p className="text-xs font-semibold uppercase text-muted">Time (IST)</p>
              <p className="text-text">{formatTimestampIST(selectedLog.createdAt)}</p>
            </div>
            <div className="space-y-1">
              <p className="text-xs font-semibold uppercase text-muted">Target</p>
              <p className="font-mono text-xs text-text break-all">
                {selectedLog.entity} / {selectedLog.entityId}
              </p>
            </div>
            {selectedLog.before && (
              <div className="space-y-1">
                <p className="text-xs font-semibold uppercase text-muted">Before</p>
                <pre className="overflow-x-auto rounded-input border border-border bg-bg p-3 text-xs text-text">
                  {JSON.stringify(selectedLog.before, null, 2)}
                </pre>
              </div>
            )}
            {selectedLog.after && (
              <div className="space-y-1">
                <p className="text-xs font-semibold uppercase text-muted">After</p>
                <pre className="overflow-x-auto rounded-input border border-border bg-bg p-3 text-xs text-text">
                  {JSON.stringify(selectedLog.after, null, 2)}
                </pre>
              </div>
            )}
          </div>
        )}
      </Drawer>
    </div>
  );
}
