import { Component } from 'react';
import { AlertTriangle, RotateCw } from 'lucide-react';
import { Button } from '../components/ui/Button.jsx';

export class ErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error) {
    return {
      hasError: true,
      message: error?.message || 'An unexpected error occurred.',
    };
  }

  handleReload = () => {
    this.setState({ hasError: false, message: '' });
    window.location.reload();
  };

  render() {
    if (this.state.hasError) {
      return (
        <main className="flex min-h-screen items-center justify-center bg-bg p-6 text-text">
          <div className="w-full max-w-md rounded-card border border-border bg-surface p-6 text-center ln-card-shadow">
            <span className="mx-auto mb-3 inline-flex h-12 w-12 items-center justify-center rounded-full bg-danger/12 text-danger">
              <AlertTriangle className="h-6 w-6" aria-hidden="true" />
            </span>
            <h1 className="font-heading text-xl font-bold text-text">
              Something went wrong
            </h1>
            <p className="mt-2 text-sm text-muted">
              {this.state.message}
            </p>
            <Button
              variant="primary"
              leftIcon={RotateCw}
              onClick={this.handleReload}
              className="mt-5"
            >
              Reload page
            </Button>
          </div>
        </main>
      );
    }

    return this.props.children;
  }
}
