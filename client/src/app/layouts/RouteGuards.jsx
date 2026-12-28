import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { Skeleton, ErrorState } from '../../components/ui/index.js';
import { useAuth } from '../../features/auth/api/AuthContext.jsx';
import { getRoleHomePath } from '../../features/auth/api/authStorage.js';
import AdminLayout from './AdminLayout.jsx';
import TeacherLayout from './TeacherLayout.jsx';
import StudentLayout from './StudentLayout.jsx';
import ParentLayout from './ParentLayout.jsx';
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
    return <Navigate to="/login" state={{ from: location.pathname }} replace />;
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

export function RequireRole({ role }) {
  const { user } = useAuth();
  if (!user) return <Navigate to="/login" replace />;
  if (user.role !== role) {
    return <Navigate to={getRoleHomePath(user.role)} replace />;
  }
  return <Outlet />;
}

export function GuestOnly() {
  const { token, user, isInitializing } = useAuth();
  if (isInitializing) {
    return <AuthLoadingScreen />;
  }
  if (token && user) {
    return (
      <Navigate
        to={user.mustChangePassword ? '/change-password' : getRoleHomePath(user.role)}
        replace
      />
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
  return <Outlet />;
}
