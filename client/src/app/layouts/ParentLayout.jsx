import {
  BarChart3,
  CheckSquare,
  ClipboardList,
  IndianRupee,
  LayoutDashboard,
  MessageSquare,
  UserCircle,
  Users,
} from 'lucide-react';
import { RoleShell } from './RoleShell.jsx';

const PARENT_NAV = [
  { to: '/parent', label: 'Dashboard', icon: LayoutDashboard, end: true },
  { to: '/parent/children', label: 'My Children', icon: Users },
  { to: '/parent/fees', label: 'Fees', icon: IndianRupee },
  { to: '/parent/attendance', label: 'Attendance', icon: CheckSquare },
  { to: '/parent/assignments', label: 'Assignments', icon: ClipboardList },
  { label: 'Progress', icon: BarChart3, disabled: true },
  { label: 'Messages', icon: MessageSquare, disabled: true },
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
