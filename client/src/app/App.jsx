import { ErrorBoundary } from './ErrorBoundary.jsx';
import { AppProviders } from './providers.jsx';
import { AppRouter } from './router.jsx';

export default function App() {
  return (
    <ErrorBoundary>
      <AppProviders>
        <AppRouter />
      </AppProviders>
    </ErrorBoundary>
  );
}
