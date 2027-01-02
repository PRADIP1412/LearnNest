import {
  IndianRupee,
  LayoutDashboard,
  UserCircle,
  Wallet,
} from 'lucide-react';
import { RoleShell } from './RoleShell.jsx';

const ACCOUNTANT_NAV = [
  { to: '/accountant', label: 'Dashboard', icon: LayoutDashboard, end: true },
  { to: '/accountant/fees', label: 'Fees & Receipts', icon: IndianRupee },
  { to: '/accountant/salaries', label: 'Salaries', icon: Wallet },
  { to: '/profile', label: 'Profile', icon: UserCircle },
];

export default function AccountantLayout() {
  return (
    <RoleShell
      roleLabel="Accountant Portal"
      badgeVariant="neutral"
      navItems={ACCOUNTANT_NAV}
    />
  );
}
