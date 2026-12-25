import { Users } from 'lucide-react';
import { Badge, Card, EmptyState, PageHeader } from '../../components/ui/index.js';
import { useAuth } from '../auth/api/AuthContext.jsx';

export default function AdminDashboardPage() {
  const { user } = useAuth();

  return (
    <div className="space-y-6">
      <PageHeader
        title={`Welcome, ${user?.name || 'Admin'}`}
        description="Institute administration overview. User management, academics, fees, and analytics arrive in Sections 1.3–7."
        badge={<Badge variant="accent">Admin</Badge>}
      />
      <Card title="Admin Dashboard" description="Placeholder view for Section 1.2">
        <EmptyState
          icon={Users}
          title="Modules coming next"
          description="Student/teacher accounts (1.3), courses & batches (Section 2), and fee plans (Section 3) will appear here."
        />
      </Card>
    </div>
  );
}
