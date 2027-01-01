import { ErrorBoundary } from './ErrorBoundary.jsx';
import { AppProviders } from './providers.jsx';
import { AppRouter } from './router.jsx';
import { PwaUpdateBanner } from '../components/pwa/PwaUpdateBanner.jsx';

export default function App() {
  return (
    <ErrorBoundary>
      <AppProviders>
        <AppRouter />
        <PwaUpdateBanner />
      </AppProviders>
    </ErrorBoundary>
  );
}
