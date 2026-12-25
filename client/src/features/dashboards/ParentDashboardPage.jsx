import { BarChart3 } from 'lucide-react';
import { Badge, Card, EmptyState, PageHeader } from '../../components/ui/index.js';
import { useAuth } from '../auth/api/AuthContext.jsx';

export default function ParentDashboardPage() {
  const { user } = useAuth();

  return (
    <div className="space-y-6">
      <PageHeader
        title={`Welcome, ${user?.name || 'Parent'}`}
        description="Track your children's attendance, performance, fees, and teacher feedback."
        badge={<Badge variant="neutral">Parent</Badge>}
      />
      <Card title="Parent Dashboard" description="Placeholder view for Section 1.2">
        <EmptyState
          icon={BarChart3}
          title="No linked students yet"
          description="Once students are linked to your account in Section 1.3, their progress and fee status will appear here."
        />
      </Card>
    </div>
  );
}
