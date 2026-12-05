import { Component, type ReactNode } from 'react';

/** Keeps one broken app from taking down the desktop. */
export class ErrorBoundary extends Component<
  { label: string; children: ReactNode },
  { error: Error | null }
> {
  override state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  override render() {
    if (this.state.error) {
      return (
        <div role="alert" style={{ padding: 'var(--s-4)' }}>
          <p style={{ marginTop: 0 }}>{this.props.label} stopped working.</p>
          <p className="muted mono" style={{ fontSize: 'var(--text-sm)' }}>
            {this.state.error.message}
          </p>
          <button type="button" className="btn" onClick={() => this.setState({ error: null })}>
            Try again
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}
