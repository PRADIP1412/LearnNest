import {
  BookOpen,
  CheckSquare,
  ClipboardList,
  IndianRupee,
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
  { to: '/student/attendance', label: 'Attendance', icon: CheckSquare },
  { to: '/student/fees', label: 'Fees', icon: IndianRupee },
  { to: '/student/recordings', label: 'Recordings', icon: Video },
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
