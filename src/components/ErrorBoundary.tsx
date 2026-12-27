import { Component, type ErrorInfo, type ReactNode } from 'react';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = {
    hasError: false,
    message: '',
  };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    let readable = 'Something went wrong while loading this view.';
    try {
      const parsed = JSON.parse(error.message) as { error?: string };
      if (parsed?.error) readable = parsed.error;
    } catch {
      if (error.message && error.message.length < 220) {
        readable = error.message;
      }
    }
    return { hasError: true, message: readable };
  }

  componentDidCatch(_error: Error, _info: ErrorInfo) {
    // Handled cleanly via fallback UI without leaking internal stack traces
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex min-h-screen flex-col items-center justify-center bg-[#000000] px-6 text-center text-white">
          <img
            src="/tcd-crimson-logo.png"
            alt="TRENDCALLDOOM (TCD) logo"
            width={760}
            height={372}
            decoding="async"
            className="h-14 w-auto select-none object-contain"
          />
          <h1 className="tcd-display-grunge mt-4 text-3xl">Unable to load page</h1>
          <p className="mt-2 max-w-md text-sm text-[#a1a1aa]">{this.state.message}</p>
          <button
            type="button"
            onClick={() => window.location.assign('/')}
            className="tcd-display-label mt-6 rounded-full border border-[#C81D1A] bg-[#C81D1A] px-7 py-2.5 text-sm text-white transition-colors hover:bg-[#E02420]"
          >
            Reload TRENDCALLDOOM
          </button>
        </div>
      );
    }

    return this.props.children;
  }
}
