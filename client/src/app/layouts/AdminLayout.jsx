import {
  BookOpen,
  Calendar,
  CalendarOff,
  CheckSquare,
  ClipboardList,
  Database,
  FileBarChart2,
  FileQuestion,
  FileText,
  History,
  IndianRupee,
  Layers,
  LayoutDashboard,
  LifeBuoy,
  Megaphone,
  MessageSquare,
  RefreshCw,
  Settings,
  Swords,
  Trophy,
  UserCircle,
  UserCheck,
  Users,
  Wallet,
} from 'lucide-react';
import { RoleShell } from './RoleShell.jsx';

const ADMIN_NAV = [
  { to: '/admin', label: 'Dashboard', icon: LayoutDashboard, end: true },
  { to: '/admin/users', label: 'Users', icon: Users },
  { to: '/admin/academics', label: 'Academics', icon: BookOpen },
  { to: '/admin/batches', label: 'Batches', icon: Layers },
  { to: '/admin/calendar', label: 'Calendar', icon: Calendar },
  { to: '/admin/leaves', label: 'Leaves & Cover', icon: CalendarOff },
  { to: '/admin/ptm', label: 'PTM', icon: Calendar },
  { to: '/admin/attendance', label: 'Attendance', icon: CheckSquare },
  { to: '/admin/recordings', label: 'Recordings', icon: BookOpen },
  { to: '/admin/materials', label: 'Materials', icon: BookOpen },
  { to: '/admin/assignments', label: 'Assignments', icon: ClipboardList },
  { to: '/admin/questions', label: 'Question Bank', icon: FileQuestion },
  { to: '/admin/tests', label: 'Tests', icon: FileText },
  { to: '/admin/performance', label: 'Performance', icon: Trophy },
  { to: '/admin/competitions', label: 'Competitions', icon: Swords },
  { to: '/admin/revision', label: 'Revision', icon: RefreshCw },
  { to: '/admin/doubts', label: 'Doubts', icon: MessageSquare },
  { to: '/admin/messages', label: 'Messages', icon: MessageSquare },
  { to: '/admin/announcements', label: 'Announcements', icon: Megaphone },
  { to: '/admin/tickets', label: 'Tickets', icon: LifeBuoy },
  { to: '/admin/fees', label: 'Fees', icon: IndianRupee },
  { to: '/admin/salaries', label: 'Salaries', icon: Wallet },
  { to: '/admin/teacher-performance', label: 'Teacher Perf.', icon: UserCheck },
  { to: '/admin/activity-logs', label: 'Activity Logs', icon: History },
  { to: '/admin/reports', label: 'Reports', icon: FileBarChart2 },
  { to: '/admin/settings', label: 'Settings', icon: Settings },
  { to: '/admin/backups', label: 'Backups', icon: Database },
  { to: '/profile', label: 'Profile', icon: UserCircle },
];

export default function AdminLayout() {
  return (
    <RoleShell
      roleLabel="Admin Portal"
      badgeVariant="accent"
      navItems={ADMIN_NAV}
    />
  );
}
