/**
 * Catches errors thrown while rendering (a broken level file, a bug in a screen) and shows the
 * error screen instead of unmounting everything to a blank page. Only Reload is offered: the
 * state that threw is still there, so rendering it again would throw again.
 */
import { Component, type ReactNode } from 'react';
import { ErrorScreen } from './screens/ErrorScreen';

interface State {
  readonly message: string | null;
}

export class ErrorBoundary extends Component<{ children: ReactNode }, State> {
  override state: State = { message: null };

  static getDerivedStateFromError(error: unknown): State {
    return { message: error instanceof Error ? error.message : String(error) };
  }

  override componentDidCatch(error: unknown) {
    console.error(error);
  }

  override render() {
    return this.state.message === null ? (
      this.props.children
    ) : (
      <ErrorScreen message={this.state.message} />
    );
  }
}
