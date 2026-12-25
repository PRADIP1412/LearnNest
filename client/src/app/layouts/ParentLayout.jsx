import {
  BarChart3,
  CheckSquare,
  IndianRupee,
  LayoutDashboard,
  MessageSquare,
  UserCircle,
} from 'lucide-react';
import { RoleShell } from './RoleShell.jsx';

const PARENT_NAV = [
  { to: '/parent', label: 'Dashboard', icon: LayoutDashboard, end: true },
  { label: 'Attendance', icon: CheckSquare, disabled: true },
  { label: 'Progress', icon: BarChart3, disabled: true },
  { label: 'Fees', icon: IndianRupee, disabled: true },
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
