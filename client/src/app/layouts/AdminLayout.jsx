import {
  BookOpen,
  Calendar,
  FileBarChart2,
  History,
  IndianRupee,
  LayoutDashboard,
  Settings,
  UserCircle,
  Users,
} from 'lucide-react';
import { RoleShell } from './RoleShell.jsx';

const ADMIN_NAV = [
  { to: '/admin', label: 'Dashboard', icon: LayoutDashboard, end: true },
  { to: '/admin/users', label: 'Users', icon: Users },
  { to: '/admin/activity-logs', label: 'Activity Logs', icon: History },
  { label: 'Academics', icon: BookOpen, disabled: true },
  { label: 'Timetable', icon: Calendar, disabled: true },
  { label: 'Fees', icon: IndianRupee, disabled: true },
  { label: 'Reports', icon: FileBarChart2, disabled: true },
  { label: 'Settings', icon: Settings, disabled: true },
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
