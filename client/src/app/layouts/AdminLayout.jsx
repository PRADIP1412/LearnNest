import {
  BookOpen,
  Calendar,
  FileBarChart2,
  IndianRupee,
  LayoutDashboard,
  Settings,
  UserCircle,
  Users,
} from 'lucide-react';
import { RoleShell } from './RoleShell.jsx';

const ADMIN_NAV = [
  { to: '/admin', label: 'Dashboard', icon: LayoutDashboard, end: true },
  { label: 'Users', icon: Users, disabled: true },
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
