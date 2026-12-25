import {
  BookOpen,
  ClipboardList,
  Layers,
  LayoutDashboard,
  MessageSquare,
  RefreshCw,
  UserCircle,
  Video,
} from 'lucide-react';
import { RoleShell } from './RoleShell.jsx';

const STUDENT_NAV = [
  { to: '/student', label: 'Dashboard', icon: LayoutDashboard, end: true },
  { to: '/student/batch', label: 'My Batch', icon: Layers },
  { label: 'Classes', icon: Video, disabled: true },
  { label: 'Notes & DPP', icon: BookOpen, disabled: true },
  { label: 'Tests', icon: ClipboardList, disabled: true },
  { label: 'Revision Loop', icon: RefreshCw, disabled: true },
  { label: 'Doubts', icon: MessageSquare, disabled: true },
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
