import { lazy, Suspense } from 'react';
import { createBrowserRouter, RouterProvider } from 'react-router-dom';
import { Skeleton } from '../components/ui/Skeleton.jsx';
import { AppShell } from './AppShell.jsx';
import AdminLayout from './layouts/AdminLayout.jsx';
import TeacherLayout from './layouts/TeacherLayout.jsx';
import StudentLayout from './layouts/StudentLayout.jsx';
import ParentLayout from './layouts/ParentLayout.jsx';
import {
  GuestOnly,
  RequireAuth,
  RequireRole,
  RoleAwareLayout,
  RoleHomeRedirect,
} from './layouts/RouteGuards.jsx';

const LoginPage = lazy(() => import('../features/auth/pages/LoginPage.jsx'));
const ForgotPasswordPage = lazy(() => import('../features/auth/pages/ForgotPasswordPage.jsx'));
const ResetPasswordPage = lazy(() => import('../features/auth/pages/ResetPasswordPage.jsx'));
const ChangePasswordPage = lazy(() => import('../features/auth/pages/ChangePasswordPage.jsx'));
const ProfilePage = lazy(() => import('../features/auth/pages/ProfilePage.jsx'));

const AdminDashboardPage = lazy(() => import('../features/dashboards/AdminDashboardPage.jsx'));
const UsersListPage = lazy(() => import('../features/users/pages/UsersListPage.jsx'));
const UserCreatePage = lazy(() => import('../features/users/pages/UserCreatePage.jsx'));
const UserDetailPage = lazy(() => import('../features/users/pages/UserDetailPage.jsx'));
const ActivityLogsPage = lazy(() => import('../features/activityLogs/pages/ActivityLogsPage.jsx'));
const TeacherDashboardPage = lazy(() => import('../features/dashboards/TeacherDashboardPage.jsx'));
const StudentDashboardPage = lazy(() => import('../features/dashboards/StudentDashboardPage.jsx'));
const ParentDashboardPage = lazy(() => import('../features/dashboards/ParentDashboardPage.jsx'));

const UiPreviewPage = lazy(() => import('../features/preview/UiPreviewPage.jsx'));
const NotFoundPage = lazy(() => import('./NotFoundPage.jsx'));

function RouteLoader() {
  return (
    <div className="mx-auto max-w-4xl space-y-4 p-6">
      <Skeleton className="h-9 w-56" />
      <Skeleton className="h-4 w-full max-w-lg" />
      <div className="grid gap-4 pt-2 sm:grid-cols-3">
        <Skeleton className="h-28 rounded-card" />
        <Skeleton className="h-28 rounded-card" />
        <Skeleton className="h-28 rounded-card" />
      </div>
    </div>
  );
}

function LazyPage({ Component }) {
  return (
    <Suspense fallback={<RouteLoader />}>
      <Component />
    </Suspense>
  );
}

const router = createBrowserRouter([
  // Home redirects based on session & role
  { path: '/', element: <RoleHomeRedirect /> },

  // Guest-only auth routes
  {
    element: <GuestOnly />,
    children: [
      { path: '/login', element: <LazyPage Component={LoginPage} /> },
      { path: '/forgot-password', element: <LazyPage Component={ForgotPasswordPage} /> },
    ],
  },

  // Public reset link route (works regardless of session)
  { path: '/reset-password', element: <LazyPage Component={ResetPasswordPage} /> },

  // Temporary UI preview route
  {
    path: '/ui-preview',
    element: <AppShell />,
    children: [{ index: true, element: <LazyPage Component={UiPreviewPage} /> }],
  },

  // Allowed even while mustChangePassword is true
  {
    element: <RequireAuth allowMustChangePassword />,
    children: [
      { path: '/change-password', element: <LazyPage Component={ChangePasswordPage} /> },
      {
        element: <RoleAwareLayout />,
        children: [
          { path: '/profile', element: <LazyPage Component={ProfilePage} /> },
        ],
      },
    ],
  },

  // Role-protected portals (blocked while mustChangePassword is true)
  {
    element: <RequireAuth />,
    children: [
      {
        path: '/admin',
        element: <RequireRole role="admin" />,
        children: [
          {
            element: <AdminLayout />,
            children: [
              { index: true, element: <LazyPage Component={AdminDashboardPage} /> },
              { path: 'users', element: <LazyPage Component={UsersListPage} /> },
              { path: 'users/new', element: <LazyPage Component={UserCreatePage} /> },
              { path: 'users/:id', element: <LazyPage Component={UserDetailPage} /> },
              { path: 'activity-logs', element: <LazyPage Component={ActivityLogsPage} /> },
            ],
          },
        ],
      },
      {
        path: '/teacher',
        element: <RequireRole role="teacher" />,
        children: [
          {
            element: <TeacherLayout />,
            children: [{ index: true, element: <LazyPage Component={TeacherDashboardPage} /> }],
          },
        ],
      },
      {
        path: '/student',
        element: <RequireRole role="student" />,
        children: [
          {
            element: <StudentLayout />,
            children: [{ index: true, element: <LazyPage Component={StudentDashboardPage} /> }],
          },
        ],
      },
      {
        path: '/parent',
        element: <RequireRole role="parent" />,
        children: [
          {
            element: <ParentLayout />,
            children: [{ index: true, element: <LazyPage Component={ParentDashboardPage} /> }],
          },
        ],
      },
    ],
  },

  // Catch-all 404
  {
    path: '*',
    element: <LazyPage Component={NotFoundPage} />,
  },
]);

export function AppRouter() {
  return <RouterProvider router={router} />;
}
