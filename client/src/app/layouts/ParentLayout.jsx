import {
  BarChart3,
  Calendar,
  CheckSquare,
  ClipboardList,
  FileText,
  History,
  IndianRupee,
  LayoutDashboard,
  LifeBuoy,
  Megaphone,
  MessageSquare,
  UserCircle,
  Users,
} from 'lucide-react';
import { RoleShell } from './RoleShell.jsx';

const PARENT_NAV = [
  { to: '/parent', label: 'Dashboard', icon: LayoutDashboard, end: true },
  { to: '/parent/children', label: 'My Children', icon: Users },
  { to: '/parent/ptm', label: 'PTM', icon: Calendar },
  { to: '/parent/fees', label: 'Fees', icon: IndianRupee },
  { to: '/parent/attendance', label: 'Attendance', icon: CheckSquare },
  { to: '/parent/assignments', label: 'Assignments', icon: ClipboardList },
  { to: '/parent/tests', label: 'Tests', icon: FileText },
  { to: '/parent/performance', label: 'Performance', icon: BarChart3 },
  { to: '/parent/history', label: 'Academic History', icon: History },
  { to: '/parent/messages', label: 'Messages', icon: MessageSquare },
  { to: '/parent/announcements', label: 'Announcements', icon: Megaphone },
  { to: '/tickets', label: 'Feedback & Help', icon: LifeBuoy },
  { to: '/profile', label: 'Profile', icon: UserCircle },
];

export default function ParentLayout() {
  return (
    <RoleShell
      roleLabel="Parent Portal"
      badgeVariant="neutral"
      navItems={PARENT_NAV}
    />
  );
}
