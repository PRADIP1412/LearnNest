import { BookOpen } from 'lucide-react';
import { Badge, Card, EmptyState, PageHeader } from '../../components/ui/index.js';
import { useAuth } from '../auth/api/AuthContext.jsx';

export default function TeacherDashboardPage() {
  const { user } = useAuth();

  return (
    <div className="space-y-6">
      <PageHeader
        title={`Welcome, ${user?.name || 'Teacher'}`}
        description="Your classes, attendance, study materials, tests, and assigned doubts will appear here."
        badge={<Badge variant="primary">Teacher</Badge>}
      />
      <Card title="Teacher Dashboard" description="Placeholder view for Section 1.2">
        <EmptyState
          icon={BookOpen}
          title="No assigned batches yet"
          description="Once batches and timetables are created in Section 2, your teaching schedule will appear here."
        />
      </Card>
    </div>
  );
}
