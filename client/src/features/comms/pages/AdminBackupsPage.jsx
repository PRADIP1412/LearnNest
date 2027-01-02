import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Database, Play, ShieldCheck } from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  PageHeader,
  Skeleton,
  StatCard,
  useToast,
} from '../../../components/ui/index.js';
import { apiClient } from '../../../lib/axios.js';

function formatBytes(bytes = 0) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

function statusBadge(status) {
  if (status === 'success') return <Badge variant="success">Success</Badge>;
  if (status === 'failed') return <Badge variant="danger">Failed</Badge>;
  if (status === 'running') return <Badge variant="accent">Running</Badge>;
  return <Badge variant="neutral">Pruned</Badge>;
}

export default function AdminBackupsPage() {
  const { toast } = useToast();
  const qc = useQueryClient();

  const query = useQuery({
    queryKey: ['admin', 'backups'],
    queryFn: async () => (await apiClient.get('/backups')).data,
    staleTime: 10 * 1000,
  });

  const runMut = useMutation({
    mutationFn: async () => (await apiClient.post('/backups/run')).data,
    onSuccess: (data) => {
      qc.invalidateQueries({ queryKey: ['admin', 'backups'] });
      toast({
        tone: 'success',
        title: 'Encrypted backup completed',
        message: `${data?.backup?.documentCount || 0} documents saved in ${data?.backup?.chunkCount || 0} chunk(s).`,
      });
    },
    onError: (err) => {
      qc.invalidateQueries({ queryKey: ['admin', 'backups'] });
      toast({ tone: 'error', title: 'Backup failed', message: err?.message });
    },
  });

  if (query.isPending) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-10 w-56" />
        <Skeleton className="h-32 rounded-card" />
        <Skeleton className="h-48 rounded-card" />
      </div>
    );
  }
  if (query.isError) {
    return <ErrorState message={query.error?.message} onRetry={() => query.refetch()} />;
  }

  const { config, lastSuccessAt, lastFailure, backups = [] } = query.data;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Database Backups"
        description="Daily compressed, AES-256-GCM encrypted MongoDB backups stored privately on Cloudinary (last 7 kept)."
        actions={
          <Button
            leftIcon={Play}
            loading={runMut.isPending}
            disabled={!config.keyConfigured}
            onClick={() => runMut.mutate()}
          >
            Run Backup Now
          </Button>
        }
      />

      <div className="grid gap-3 grid-cols-1 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Daily schedule"
          value={config.enabled ? 'Enabled' : 'Disabled'}
          icon={Database}
        />
        <StatCard
          label="Encryption key"
          value={config.keyConfigured ? `Set (${config.keyFingerprint})` : 'Missing'}
          icon={ShieldCheck}
        />
        <StatCard
          label="Retention"
          value={`Last ${config.retentionCount}`}
        />
        <StatCard
          label="Last success"
          value={lastSuccessAt ? new Date(lastSuccessAt).toLocaleDateString('en-IN') : 'None yet'}
        />
      </div>

      {lastFailure && (
        <div className="rounded-input border border-danger/40 bg-danger/10 p-3.5 text-sm text-text flex items-start gap-2.5">
          <AlertTriangle className="h-5 w-5 shrink-0 text-danger mt-0.5" aria-hidden="true" />
          <div>
            <p className="font-semibold">Latest failure: {lastFailure.backupId}</p>
            <p className="text-xs text-muted">{lastFailure.error}</p>
          </div>
        </div>
      )}

      <Card title="Important Backup Limits">
        <ul className="list-disc pl-5 space-y-1.5 text-xs text-muted">
          <li>
            <strong className="text-text">Not backed up:</strong> {config.notBackedUp}
          </li>
          <li>
            <strong className="text-text">If the key is lost:</strong> {config.keyLossWarning}
          </li>
          <li>
            <strong className="text-text">Storage location:</strong> Private authenticated raw objects under{' '}
            <code className="break-all">{config.dbFolder}</code> (encrypted manifest included for empty-DB recovery).
          </li>
        </ul>
      </Card>

      <Card title="Recent Backup Runs">
        {backups.length === 0 ? (
          <EmptyState
            icon={Database}
            title="No backups yet"
            description="Configure BACKUP_ENCRYPTION_KEY in the server environment, then run a manual backup or enable daily backups."
          />
        ) : (
          <ul className="space-y-2.5 text-sm">
            {backups.map((b) => (
              <li
                key={b.id}
                className="rounded-input border border-border bg-bg/50 p-3.5 flex flex-wrap items-start justify-between gap-2"
              >
                <div className="min-w-0 space-y-1">
                  <p className="font-semibold text-text break-all">{b.backupId}</p>
                  <p className="text-xs text-muted">
                    {new Date(b.startedAt).toLocaleString('en-IN')} · {b.trigger} ·{' '}
                    {b.snapshotMode === 'snapshot' ? 'Snapshot' : 'Sequential'} ·{' '}
                    {b.documentCount} docs · {formatBytes(b.encryptedBytes)} ({b.chunkCount} chunk{b.chunkCount === 1 ? '' : 's'})
                  </p>
                  {b.error && <p className="text-xs text-danger">{b.error}</p>}
                </div>
                {statusBadge(b.status)}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
