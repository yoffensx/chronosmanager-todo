/**
 * Tiny app-wide error channel.
 *
 * Decoupled from React context so it can be used from plain modules (the store,
 * storage layer, etc.). A single <ErrorToaster> mounted at the root listens for
 * "app:error" events and surfaces them to the user, so a failed background write
 * never fails silently and never crashes the tree.
 */
import { translate } from "@/shared/lib/i18n"
import { getStoredLocale } from "@/shared/lib/theme"

const ERROR_EVENT = "app:error"

export function reportError(message: string, cause?: unknown): void {
  let displayMessage = message
  if (cause !== undefined) {
    console.error(`[app] ${message}`, cause)
    const errString = cause && typeof cause === "object" && "message" in cause
      ? String((cause as { message: unknown }).message)
      : String(cause)
    displayMessage = `${message} (${errString})`
  } else {
    console.error(`[app] ${message}`)
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(ERROR_EVENT, { detail: displayMessage }))
  }
}

export function onError(handler: (message: string) => void): () => void {
  const listener = (e: Event) => handler((e as CustomEvent<string>).detail)
  window.addEventListener(ERROR_EVENT, listener)
  return () => window.removeEventListener(ERROR_EVENT, listener)
}

/**
 * Run an optimistic persistence operation without letting failures crash the
 * app or vanish silently. On error it invokes `rollback` (revert the optimistic
 * UI change) and shows a toast. Never throws.
 */
export function guard(
  op: () => Promise<unknown> | unknown,
  options: { rollback?: () => void; message?: string } = {},
): void {
  const { rollback, message = translate("errSaveFailed", getStoredLocale()) } = options
  const fail = (cause: unknown) => {
    try {
      rollback?.()
    } catch (rollbackErr) {
      console.error("[app] rollback failed", rollbackErr)
    }
    reportError(message, cause)
  }
  try {
    const result = op()
    if (result instanceof Promise) {
      result.catch(fail)
    }
  } catch (cause) {
    fail(cause)
  }
}
