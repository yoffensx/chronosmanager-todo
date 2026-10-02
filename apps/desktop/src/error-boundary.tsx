import { Component, type ErrorInfo, type ReactNode } from "react"
import { RotateCcw } from "lucide-react"
import { translate } from "@/shared/lib/i18n"
import { getStoredLocale } from "@/shared/lib/theme"

interface Props {
  children: ReactNode
  /** Optional custom fallback. Receives the error and a reset callback. */
  fallback?: (error: Error, reset: () => void) => ReactNode
  /** Remount children when this value changes (e.g. route pathname). */
  resetKey?: unknown
}

interface State {
  error: Error | null
}

/**
 * Catches render/runtime errors in the subtree and shows a recovery UI instead
 * of unmounting the whole app to a blank white screen.
 */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null }

  static getDerivedStateFromError(error: Error): State {
    return { error }
  }

  componentDidUpdate(prev: Props) {
    // Auto-recover when navigating to a different route.
    if (this.state.error && prev.resetKey !== this.props.resetKey) {
      this.setState({ error: null })
    }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("[ErrorBoundary]", error, info.componentStack)
  }

  reset = () => this.setState({ error: null })

  render() {
    const { error } = this.state
    if (!error) return this.props.children

    if (this.props.fallback) return this.props.fallback(error, this.reset)

    const locale = getStoredLocale()
    return (
      <div
        role="alert"
        className="flex h-full min-h-[60vh] w-full flex-col items-center justify-center gap-4 bg-background p-6 text-center text-foreground"
      >
        <div className="flex max-w-md flex-col items-center gap-3">
          <h1 className="text-lg font-semibold text-balance">{translate("somethingWrong", locale)}</h1>
          <p className="text-pretty text-sm text-muted-foreground">
            {translate("unexpectedErrorFull", locale)}
          </p>
          {error.message && (
            <pre className="max-w-full overflow-auto rounded-lg bg-muted px-3 py-2 text-left text-xs text-muted-foreground">
              {error.message}
            </pre>
          )}
          <div className="mt-2 flex gap-2">
            <button
              onClick={this.reset}
              className="flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground transition-colors hover:opacity-90"
            >
              <RotateCcw className="h-4 w-4" />
              {translate("tryAgain", locale)}
            </button>
            <button
              onClick={() => window.location.reload()}
              className="rounded-lg border border-border px-4 py-2 text-sm font-semibold text-foreground transition-colors hover:bg-muted"
            >
              {translate("reloadApp", locale)}
            </button>
          </div>
        </div>
      </div>
    )
  }
}
