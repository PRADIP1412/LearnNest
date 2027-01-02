import {
  BookOpen,
  Calendar,
  CalendarOff,
  CheckSquare,
  ClipboardList,
  FileBarChart2,
  FileQuestion,
  FileText,
  LayoutDashboard,
  LifeBuoy,
  Megaphone,
  MessageSquare,
  RefreshCw,
  Swords,
  Trophy,
  UserCircle,
  UserCheck,
  Users,
  Video,
  Wallet,
} from 'lucide-react';
import { RoleShell } from './RoleShell.jsx';

const TEACHER_NAV = [
  { to: '/teacher', label: 'Dashboard', icon: LayoutDashboard, end: true },
  { to: '/teacher/batches', label: 'My Batches', icon: BookOpen },
  { to: '/teacher/classes', label: 'Classes', icon: Video },
  { to: '/teacher/recordings', label: 'Recordings', icon: BookOpen },
  { to: '/teacher/leaves', label: 'Leaves', icon: CalendarOff },
  { to: '/teacher/ptm', label: 'PTM', icon: Calendar },
  { to: '/teacher/students', label: 'Students', icon: Users },
  { to: '/teacher/attendance', label: 'Attendance', icon: CheckSquare },
  { to: '/teacher/materials', label: 'Materials', icon: BookOpen },
  { to: '/teacher/assignments', label: 'Assignments', icon: ClipboardList },
  { to: '/teacher/questions', label: 'Question Bank', icon: FileQuestion },
  { to: '/teacher/tests', label: 'Tests', icon: FileText },
  { to: '/teacher/performance', label: 'Performance', icon: Trophy },
  { to: '/teacher/competitions', label: 'Competitions', icon: Swords },
  { to: '/teacher/revision', label: 'Revision', icon: RefreshCw },
  { to: '/teacher/doubts', label: 'Doubts', icon: MessageSquare },
  { to: '/teacher/messages', label: 'Messages', icon: MessageSquare },
  { to: '/teacher/announcements', label: 'Announcements', icon: Megaphone },
  { to: '/teacher/reports', label: 'Reports', icon: FileBarChart2 },
  { to: '/teacher/salary', label: 'My Salary', icon: Wallet },
  { to: '/teacher/my-performance', label: 'My Performance', icon: UserCheck },
  { to: '/tickets', label: 'Feedback & Help', icon: LifeBuoy },
  { to: '/profile', label: 'Profile', icon: UserCircle },
];

export default function TeacherLayout() {
  return (
    <RoleShell
      roleLabel="Teacher Portal"
      badgeVariant="primary"
      navItems={TEACHER_NAV}
    />
  );
}
