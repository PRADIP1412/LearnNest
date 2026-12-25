import { RefreshCw } from 'lucide-react';
import { Badge, Card, EmptyState, PageHeader } from '../../components/ui/index.js';
import { useAuth } from '../auth/api/AuthContext.jsx';

export default function StudentDashboardPage() {
  const { user } = useAuth();

  return (
    <div className="space-y-6">
      <PageHeader
        title={`Welcome, ${user?.name || 'Student'}`}
        description="Your classes, notes, daily quizzes, tests, and Doubt-to-Revision loop will appear here."
        badge={<Badge variant="success">Student</Badge>}
      />
      <Card title="Student Dashboard" description="Placeholder view for Section 1.2">
        <EmptyState
          icon={RefreshCw}
          title="Ready for learning"
          description="Your enrolled batch, study loop progress ring, and upcoming tests will show here in later sections."
        />
      </Card>
    </div>
  );
}
