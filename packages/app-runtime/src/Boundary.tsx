/* Keeps a fault in one part of an app to that part. A screen (or the whole
   app, where a host mounts it) that throws while rendering shows a plain error
   in its place; the rest of the page, and the studio around a preview, keep
   working. Give it a key that changes with what it shows, so moving to another
   screen or loading another version tries again. */
import { Component, type ErrorInfo, type ReactNode } from "react";
import { StatePanel } from "@ux-builder/ui/patterns";

export interface AppBoundaryProps {
  children: ReactNode;
  /** What failed, for the message: "This page", "The app". */
  what?: string;
  onError?(error: Error, info: ErrorInfo): void;
}

export class AppBoundary extends Component<AppBoundaryProps, { error: Error | null }> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    this.props.onError?.(error, info);
    if (!this.props.onError) console.error(error);
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <div data-app-fault={error.message}><StatePanel kind="error" title={`${this.props.what ?? "This page"} could not be shown`} onRetry={() => this.setState({ error: null })}>
        <p>{error.message}</p>
      </StatePanel></div>
    );
  }
}
