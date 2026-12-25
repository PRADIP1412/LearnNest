import {
  BookOpen,
  CheckSquare,
  ClipboardList,
  LayoutDashboard,
  MessageSquare,
  UserCircle,
  Video,
} from 'lucide-react';
import { RoleShell } from './RoleShell.jsx';

const TEACHER_NAV = [
  { to: '/teacher', label: 'Dashboard', icon: LayoutDashboard, end: true },
  { label: 'Classes', icon: Video, disabled: true },
  { label: 'Attendance', icon: CheckSquare, disabled: true },
  { label: 'Study Material', icon: BookOpen, disabled: true },
  { label: 'Tests', icon: ClipboardList, disabled: true },
  { label: 'Doubts', icon: MessageSquare, disabled: true },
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
