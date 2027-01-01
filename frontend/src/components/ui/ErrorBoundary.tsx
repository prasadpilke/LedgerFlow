import React from 'react';
import { AlertTriangle } from 'lucide-react';
import { Button } from './Button';

interface ErrorBoundaryState {
  hasError: boolean;
}

interface ErrorBoundaryProps {
  children: React.ReactNode;
  /** The page inside the app. Going to another one clears the error, and the menu stays in reach. */
  page?: string;
}

export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true };
  }

  componentDidUpdate(before: ErrorBoundaryProps) {
    if (this.state.hasError && before.page !== this.props.page) this.setState({ hasError: false });
  }

  render() {
    if (this.state.hasError) {
      return (
        <div
          className={`flex items-center justify-center p-6 ${this.props.page ? '' : 'min-h-screen bg-surface-bg'}`}
        >
          <div className="max-w-md w-full bg-surface border border-line rounded-md p-6 text-center">
            <div className="mx-auto w-11 h-11 rounded-md bg-status-errorBg text-status-errorText flex items-center justify-center mb-4">
              <AlertTriangle className="h-5 w-5" strokeWidth={1.75} />
            </div>
            <h1 className="text-lg font-bold text-ink">Something went wrong</h1>
            <p className="text-sm text-ink-secondary mt-1.5">
              This page stopped working. Loading it again usually helps.
            </p>
            <div className="mt-5 flex justify-center gap-2">
              <Button
                type="button"
                variant="secondary"
                onClick={() => (window.location.href = '/')}
              >
                Go to the start page
              </Button>
              <Button type="button" onClick={() => window.location.reload()}>
                Load it again
              </Button>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
