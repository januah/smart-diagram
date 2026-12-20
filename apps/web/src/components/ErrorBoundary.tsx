/**
 * ErrorBoundary — catches React rendering errors and shows a recovery screen.
 *
 * Used for the DiagramCanvas (UX-01): when the canvas fails to render (e.g.
 * missing callback binding, corrupted layout data), users see a recovery
 * screen with:
 * - Retry: re-render the canvas (clears error state)
 * - Dashboard: navigate away from the broken diagram
 * - Download saved JSON: export the current document for safekeeping
 *
 * The boundary is designed to be lightweight and focused on the canvas
 * rendering path; it does not attempt to recover the entire application.
 */
import { Component, type ReactNode, type ErrorInfo } from 'react';
import { Link } from 'react-router-dom';
import type { DiagramDocument } from '@smart-diagram/shared';

interface Props {
  children: ReactNode;
  /** Called when an error is caught (for logging). */
  onError?: (error: Error, info: ErrorInfo) => void;
  /** Optional diagram document reference for the download button. */
  exportDoc?: DiagramDocument;
  /** Optional diagram name for the download filename. */
  diagramName?: string;
}

interface State {
  hasError: boolean;
  error: Error | null;
}

/**
 * Render the error recovery screen with three options:
 * - Retry: clears the error state and re-renders children
 * - Dashboard: navigates to the home screen
 * - Download JSON: exports the document as a fallback
 */
function ErrorRecoveryScreen({
  error,
  onRetry,
  exportDoc,
  diagramName,
}: {
  error: Error;
  onRetry: () => void;
  exportDoc?: DiagramDocument;
  diagramName?: string;
}) {
  const downloadJson = () => {
    if (!exportDoc) return;
    const json = JSON.stringify(exportDoc, null, 2);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${diagramName || 'diagram'}-recovery.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  return (
    <div className="flex flex-col items-center justify-center h-full p-6 bg-amber-50 border border-amber-200 rounded-lg">
      <div className="text-amber-600 text-2xl mb-2">⚠️</div>
      <h2 className="text-lg font-semibold text-amber-800 mb-1">
        Canvas rendering failed
      </h2>
      <p className="text-sm text-amber-700 mb-1 text-center max-w-md">
        The diagram could not be displayed. This may be due to corrupted layout
        data or a rendering error.
      </p>
      {error.message && (
        <p className="text-xs text-amber-600 mb-3 font-mono bg-amber-100 px-2 py-1 rounded">
          {error.message}
        </p>
      )}
      <div className="flex gap-2">
        <button
          onClick={onRetry}
          className="px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 text-sm"
        >
          Retry
        </button>
        <Link
          to="/dashboard"
          className="px-4 py-2 border border-slate-300 text-slate-700 rounded-lg hover:bg-slate-50 text-sm"
        >
          Dashboard
        </Link>
        {exportDoc && (
          <button
            onClick={downloadJson}
            className="px-4 py-2 border border-amber-300 text-amber-700 rounded-lg hover:bg-amber-100 text-sm"
          >
            Download JSON
          </button>
        )}
      </div>
    </div>
  );
}

export class ErrorBoundary extends Component<Props, State> {
  constructor(props: Props) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    this.props.onError?.(error, info);
    // Log to console for debugging; in production, send to an error tracker
    console.error('[ErrorBoundary] Canvas rendering error:', error, info);
  }

  handleRetry = (): void => {
    this.setState({ hasError: false, error: null });
  };

  render(): ReactNode {
    if (this.state.hasError) {
      return (
        <ErrorRecoveryScreen
          error={this.state.error!}
          onRetry={this.handleRetry}
          exportDoc={this.props.exportDoc}
          diagramName={this.props.diagramName}
        />
      );
    }

    return <>{this.props.children}</>;
  }
}
