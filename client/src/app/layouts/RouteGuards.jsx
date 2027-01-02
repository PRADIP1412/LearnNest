import { Navigate, Outlet, useLocation, useSearchParams } from 'react-router-dom';
import { getSafeInternalPath } from '../../lib/safeRedirect.js';
import { Skeleton, ErrorState } from '../../components/ui/index.js';
import { useAuth } from '../../features/auth/api/AuthContext.jsx';
import { getRoleHomePath } from '../../features/auth/api/authStorage.js';
import AdminLayout from './AdminLayout.jsx';
import TeacherLayout from './TeacherLayout.jsx';
import StudentLayout from './StudentLayout.jsx';
import ParentLayout from './ParentLayout.jsx';
import AccountantLayout from './AccountantLayout.jsx';
import PublicLandingPage from '../../features/public/pages/PublicLandingPage.jsx';

function AuthLoadingScreen() {
  return (
    <main className="flex min-h-screen items-center justify-center bg-bg p-6">
      <div className="w-full max-w-md space-y-4">
        <Skeleton className="h-8 w-44" />
        <Skeleton className="h-32 rounded-card" />
        <Skeleton lines={3} />
      </div>
    </main>
  );
}

export function RequireAuth({ allowMustChangePassword = false }) {
  const location = useLocation();
  const { token, user, isInitializing, meError, refetchMe } = useAuth();

  if (isInitializing) {
    return <AuthLoadingScreen />;
  }

  if (!token) {
    const next = encodeURIComponent(`${location.pathname}${location.search || ''}`);
    return <Navigate to={`/login?next=${next}`} state={{ from: location.pathname }} replace />;
  }

  if (meError && !user) {
    // If 401 already fired, interceptor clears token and triggers redirect once.
    if (meError.status === 401) {
      return <Navigate to="/login" replace />;
    }
    return (
      <main className="flex min-h-screen items-center justify-center bg-bg p-6">
        <div className="w-full max-w-md">
          <ErrorState
            title="Could not verify session"
            message={meError.message}
            onRetry={() => refetchMe()}
          />
        </div>
      </main>
    );
  }

  if (!user) {
    return <Navigate to="/login" replace />;
  }

  if (user.mustChangePassword && !allowMustChangePassword) {
    return <Navigate to="/change-password" replace />;
  }

  return <Outlet />;
}

export function RequireRole({ role, roles }) {
  const { user } = useAuth();
  if (!user) return <Navigate to="/login" replace />;
  const allowed = roles ? roles : [role];
  if (!allowed.includes(user.role)) {
    return <Navigate to={getRoleHomePath(user.role)} replace />;
  }
  return <Outlet />;
}

export function GuestOnly() {
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const { token, user, isInitializing } = useAuth();
  if (isInitializing) {
    return <AuthLoadingScreen />;
  }
  if (token && user) {
    if (user.mustChangePassword) {
      return <Navigate to="/change-password" replace />;
    }
    const safeNext =
      getSafeInternalPath(searchParams.get('next')) ||
      getSafeInternalPath(location.state?.from);
    return (
      <Navigate to={safeNext || getRoleHomePath(user.role)} replace />
    );
  }
  return <Outlet />;
}

export function RoleHomeRedirect() {
  const { token, user, isInitializing } = useAuth();
  if (isInitializing) return <AuthLoadingScreen />;
  if (!token || !user) return <PublicLandingPage />;
  if (user.mustChangePassword) return <Navigate to="/change-password" replace />;
  return <Navigate to={getRoleHomePath(user.role)} replace />;
}

export function RoleAwareLayout() {
  const { user } = useAuth();
  if (user?.role === 'admin') return <AdminLayout />;
  if (user?.role === 'teacher') return <TeacherLayout />;
  if (user?.role === 'student') return <StudentLayout />;
  if (user?.role === 'parent') return <ParentLayout />;
  if (user?.role === 'accountant') return <AccountantLayout />;
  return <Outlet />;
}
