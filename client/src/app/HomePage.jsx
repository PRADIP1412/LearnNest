import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import {
  Activity,
  ArrowRight,
  CheckCircle2,
  Database,
  Palette,
  RotateCw,
} from 'lucide-react';
import { apiClient } from '../lib/axios.js';
import {
  Badge,
  Button,
  Card,
  ErrorState,
  PageHeader,
  Skeleton,
  StatCard,
} from '../components/ui/index.js';

export default function HomePage() {
  const healthQuery = useQuery({
    queryKey: ['system', 'health'],
    queryFn: async () => {
      const res = await apiClient.get('/health');
      return res.data;
    },
  });

  const data = healthQuery.data;

  return (
    <div className="space-y-6">
      <PageHeader
        title="LearnNest Foundation"
        description="Core API, responsive Calm Study Desk shell, and reusable UI primitives are ready. Login and business modules start in Section 1.2."
        badge={<Badge variant="primary">Section 1.1</Badge>}
        actions={
          <Link to="/ui-preview">
            <Button variant="primary" rightIcon={ArrowRight}>
              Open UI Preview
            </Button>
          </Link>
        }
      />

      <Card
        title="Live API Health Check"
        description="Fetched from GET /api/v1/health via Axios + TanStack Query."
        actions={
          <Button
            variant="secondary"
            size="sm"
            leftIcon={RotateCw}
            loading={healthQuery.isFetching}
            onClick={() => healthQuery.refetch()}
          >
            Refresh
          </Button>
        }
      >
        {healthQuery.isPending ? (
          <div className="grid gap-4 sm:grid-cols-3">
            <Skeleton className="h-24 rounded-card" />
            <Skeleton className="h-24 rounded-card" />
            <Skeleton className="h-24 rounded-card" />
          </div>
        ) : healthQuery.isError ? (
          <ErrorState
            title="API unreachable"
            message={healthQuery.error?.message}
            onRetry={() => healthQuery.refetch()}
          />
        ) : (
          <div className="grid gap-4 sm:grid-cols-3">
            <StatCard
              label="API Status"
              value={data.status?.toUpperCase()}
              hint={`Service: ${data.service}`}
              icon={CheckCircle2}
              tone="success"
            />
            <StatCard
              label="Database"
              value={data.database}
              hint={`Uptime: ${data.uptimeSec}s`}
              icon={Database}
              tone="primary"
            />
            <StatCard
              label="Today (IST)"
              value={data.todayIst}
              hint="Asia/Kolkata calendar day"
              icon={Activity}
              tone="accent"
            />
          </div>
        )}
      </Card>

      <Card
        title="Component Library"
        description="Inspect all 20 shared components in Light, Dark, and System themes across desktop and 360px mobile widths."
        actions={
          <Link to="/ui-preview">
            <Button variant="outline" size="sm" leftIcon={Palette}>
              View /ui-preview
            </Button>
          </Link>
        }
      >
        <p className="text-sm text-muted">
          Includes form controls, overlays (Modal, Drawer, Toast), responsive Table
          with card fallback below 640px, navigation Tabs, Pagination, loading/empty/error
          states, Avatar, Badge, Card, StatCard, and PageHeader.
        </p>
      </Card>
    </div>
  );
}
