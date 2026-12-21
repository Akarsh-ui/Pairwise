import { Component, type ErrorInfo, type ReactNode } from 'react';
import { RotateCcw } from 'lucide-react';

interface ErrorBoundaryProps {
  children: ReactNode;
  title?: string;
  description?: string;
  compact?: boolean;
  onReset?: () => void;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string | null;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  public state: ErrorBoundaryState = {
    hasError: false,
    errorMessage: null,
  };

  public static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error?.message || 'Unexpected interface error.',
    };
  }

  public componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('[pairwise:ui] caught render error:', error, info.componentStack);
  }

  private handleReset = () => {
    this.setState({ hasError: false, errorMessage: null });
    this.props.onReset?.();
  };

  public render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const title = this.props.title ?? 'Something went wrong';
    const description =
      this.props.description ??
      'The meeting stayed active. Try reloading this panel.';

    if (this.props.compact) {
      return (
        <div className="h-full min-h-[260px] rounded-2xl bg-[#17181D] text-[#FAFAF7] border border-white/10 p-6 flex flex-col items-center justify-center text-center gap-3">
          <h3 className="font-display text-lg font-bold">{title}</h3>
          <p className="text-xs text-[#B7BCCF] max-w-sm">{description}</p>
          {this.state.errorMessage && (
            <p className="text-[11px] font-mono text-[#FFD447] max-w-md break-words">
              {this.state.errorMessage}
            </p>
          )}
          <button
            type="button"
            onClick={this.handleReset}
            className="mt-1 inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-[#FF7139] text-white rounded-xl hover:bg-[#E2541C] transition-colors cursor-pointer"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Reload Editor
          </button>
        </div>
      );
    }

    return (
      <div className="min-h-screen bg-[#FAFAF7] flex items-center justify-center px-6">
        <div className="max-w-md w-full bg-white border border-[#17181D]/12 rounded-2xl p-8 text-center shadow-[0_14px_34px_-22px_rgba(23,24,29,0.3)]">
          <h1 className="font-display text-2xl font-bold text-[#17181D]">{title}</h1>
          <p className="mt-2 text-sm text-[#5F6372]">{description}</p>
          {this.state.errorMessage && (
            <p className="mt-3 text-xs font-mono text-[#8F2E26] bg-[#FFF2EE] border border-[#FF7139]/30 rounded-lg px-3 py-2 break-words">
              {this.state.errorMessage}
            </p>
          )}
          <button
            type="button"
            onClick={this.handleReset}
            className="mt-6 inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold bg-[#17181D] text-white rounded-xl hover:bg-[#3765F5] transition-colors cursor-pointer"
          >
            <RotateCcw className="h-4 w-4" />
            Try Again
          </button>
        </div>
      </div>
    );
  }
}
