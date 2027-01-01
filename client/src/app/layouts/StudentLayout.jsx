import {
  Bookmark,
  BookOpen,
  CheckSquare,
  ClipboardList,
  FileText,
  History,
  IdCard,
  IndianRupee,
  Layers,
  LayoutDashboard,
  LifeBuoy,
  Megaphone,
  MessageSquare,
  RefreshCw,
  Sparkles,
  Swords,
  Trophy,
  UserCircle,
  Video,
} from 'lucide-react';
import { RoleShell } from './RoleShell.jsx';
import { useAiStatusQuery } from '../../features/ai/api/useAiAndRevision.js';

const BASE_STUDENT_NAV = [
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
  { to: '/student/rewards', label: 'XP & Badges', icon: Sparkles },
  { to: '/student/id-card', label: 'ID Card', icon: IdCard },
  { to: '/student/competitions', label: 'Competitions', icon: Swords },
  { to: '/student/history', label: 'Academic History', icon: History },
  { to: '/student/revision', label: 'Revision Loop', icon: RefreshCw },
  { to: '/student/doubts', label: 'Doubts', icon: MessageSquare },
  { to: '/student/messages', label: 'Messages', icon: MessageSquare },
  { to: '/student/announcements', label: 'Announcements', icon: Megaphone },
  { to: '/tickets', label: 'Feedback & Help', icon: LifeBuoy },
  { to: '/profile', label: 'Profile', icon: UserCircle },
];

export default function StudentLayout() {
  const { data: aiStatus } = useAiStatusQuery();
  const navItems = aiStatus?.enabled
    ? [
        ...BASE_STUDENT_NAV.slice(0, 11),
        { to: '/student/ai-tutor', label: 'AI Study Tutor', icon: Sparkles },
        ...BASE_STUDENT_NAV.slice(11),
      ]
    : BASE_STUDENT_NAV;
  return (
    <RoleShell
      roleLabel="Student Portal"
      badgeVariant="success"
      navItems={navItems}
    />
  );
}
