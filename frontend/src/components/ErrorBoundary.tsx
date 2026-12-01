import { Component, type ErrorInfo, type ReactNode } from "react";

/** Catches render errors so a single bug shows a recovery screen instead of a blank page. */
export default class ErrorBoundary extends Component<
  { children: ReactNode },
  { error: Error | null }
> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  componentDidCatch(error: Error, info: ErrorInfo) {
    // Surfaced for developers; there is no error-reporting service wired up yet.
    console.error("Unhandled UI error", error, info.componentStack);
  }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div
        role="alert"
        className="flex min-h-full flex-col items-center justify-center gap-3 bg-bg p-6 text-center text-fg"
      >
        <h1 className="text-2xl font-semibold">Something went wrong</h1>
        <p className="max-w-md text-muted">
          The page hit an unexpected error. Reloading usually fixes it. If it
          keeps happening, sign out and back in.
        </p>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="h-9 rounded-md bg-brand px-4 font-semibold text-on-brand hover:bg-brand-2"
          >
            Reload
          </button>
          <button
            type="button"
            onClick={() => this.setState({ error: null })}
            className="h-9 rounded-md border border-line px-4 hover:bg-raised"
          >
            Try again
          </button>
        </div>
      </div>
    );
  }
}
