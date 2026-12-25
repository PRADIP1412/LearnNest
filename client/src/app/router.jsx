import { lazy, Suspense } from 'react';
import { createBrowserRouter, RouterProvider } from 'react-router-dom';
import { AppShell } from './AppShell.jsx';
import { Skeleton } from '../components/ui/Skeleton.jsx';

const HomePage = lazy(() => import('./HomePage.jsx'));
const UiPreviewPage = lazy(() => import('../features/preview/UiPreviewPage.jsx'));
const NotFoundPage = lazy(() => import('./NotFoundPage.jsx'));

function RouteLoader() {
  return (
    <div className="space-y-4 py-4">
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
  {
    path: '/',
    element: <AppShell />,
    children: [
      { index: true, element: <LazyPage Component={HomePage} /> },
      { path: 'ui-preview', element: <LazyPage Component={UiPreviewPage} /> },
      { path: '*', element: <LazyPage Component={NotFoundPage} /> },
    ],
  },
]);

export function AppRouter() {
  return <RouterProvider router={router} />;
}
