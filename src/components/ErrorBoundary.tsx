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
        <div className="flex min-h-screen flex-col items-center justify-center bg-[#0b0c0e] px-6 text-center text-[#f8fafc]">
          <img
            src="/tcd-logo-white.png"
            alt="TCD"
            width={600}
            height={209}
            decoding="async"
            className="h-8 w-auto select-none object-contain"
          />
          <h1 className="mt-4 font-display text-2xl font-semibold">Unable to load page</h1>
          <p className="mt-2 max-w-md text-sm text-[#9ca3af]">{this.state.message}</p>
          <button
            type="button"
            onClick={() => window.location.assign('/')}
            className="mt-6 rounded-full border border-[#c8f31d] px-6 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#c8f31d] hover:text-[#0b0c0e]"
          >
            Reload TRENDCALLDOOM
          </button>
        </div>
      );
    }

    return this.props.children;
  }
}
