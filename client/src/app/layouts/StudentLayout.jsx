import {
  Bookmark,
  BookOpen,
  CheckSquare,
  ClipboardList,
  FileText,
  IndianRupee,
  Layers,
  LayoutDashboard,
  LifeBuoy,
  Megaphone,
  MessageSquare,
  RefreshCw,
  Trophy,
  UserCircle,
  Video,
} from 'lucide-react';
import { RoleShell } from './RoleShell.jsx';

const STUDENT_NAV = [
  { to: '/student', label: 'Dashboard', icon: LayoutDashboard, end: true },
  { to: '/student/batch', label: 'My Batch', icon: Layers },
  { to: '/student/attendance', label: 'Attendance', icon: CheckSquare },
  { to: '/student/fees', label: 'Fees', icon: IndianRupee },
  { to: '/student/recordings', label: 'Recordings', icon: Video },
  { to: '/student/materials', label: 'Materials', icon: BookOpen },
  { to: '/student/assignments', label: 'Assignments', icon: ClipboardList },
  { to: '/student/tests', label: 'Tests', icon: FileText },
  { to: '/student/saved-questions', label: 'Saved Questions', icon: Bookmark },
  { to: '/student/performance', label: 'Performance', icon: Trophy },
  { to: '/student/doubts', label: 'Doubts', icon: MessageSquare },
  { to: '/student/messages', label: 'Messages', icon: MessageSquare },
  { to: '/student/announcements', label: 'Announcements', icon: Megaphone },
  { to: '/tickets', label: 'Feedback & Help', icon: LifeBuoy },
  { label: 'Revision Loop', icon: RefreshCw, disabled: true },
  { to: '/profile', label: 'Profile', icon: UserCircle },
];

export default function StudentLayout() {
  return (
    <RoleShell
      roleLabel="Student Portal"
      badgeVariant="success"
      navItems={STUDENT_NAV}
    />
  );
}
