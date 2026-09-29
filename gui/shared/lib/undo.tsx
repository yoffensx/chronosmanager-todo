/**
 * Undo-инфраструктура UI: тосты и провайдер.
 *
 * Сам стек действий живёт в undo-history (чистый модуль), восстановление —
 * в undo-actions (стор + Storage.replaceAll), хоткеи Ctrl+Z / Ctrl+Shift+Z —
 * в диспетчере App (hotkeys.tsx). Здесь только обратная связь:
 *  - контекстные тосты после деструктивных действий (pushUndo) с кнопкой
 *    «Отменить», откатывающей ровно своё действие (undoUntilEntry) — запись
 *    остаётся доступной по Ctrl+Z и после исчезновения тоста;
 *  - информационные тосты после Ctrl+Z / Ctrl+Shift+Z («Отменено: …»).
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react"
import { motion, AnimatePresence } from "motion/react"
import { Undo2 } from "lucide-react"
import { useI18n } from "@/shared/lib/i18n"
import {
  subscribeUndoHistory,
  topEntryId,
  type UndoEntry,
} from "@/shared/lib/undo-history"
import { undoUntilEntry } from "@/shared/lib/undo-actions"

const ACTION_TTL_MS = 5000
const INFO_TTL_MS = 2500
const MAX_TOASTS = 4

interface Toast {
  key: string
  kind: "action" | "info"
  label: string
  /** Запись истории, которую откатывает кнопка «Отменить» (для kind: "action"). */
  entryId: number | null
  ttl: number
}

interface UndoContextValue {
  /**
   * Показать тост «действие выполнено — можно отменить». Кнопка откатывает
   * запись истории, созданную этим действием, даже когда тост уже исчез.
   */
  pushUndo: (entry: { label: string }) => void
}

const UndoContext = createContext<UndoContextValue | null>(null)

export function UndoProvider({ children }: { children: ReactNode }) {
  const { t } = useI18n()
  const [toasts, setToasts] = useState<Toast[]>([])
  const timers = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map())

  const dismiss = useCallback((key: string) => {
    setToasts((prev) => prev.filter((t) => t.key !== key))
    const timer = timers.current.get(key)
    if (timer) {
      clearTimeout(timer)
      timers.current.delete(key)
    }
  }, [])

  const push = useCallback(
    (toast: Omit<Toast, "key">) => {
      const key = Math.random().toString(36).slice(2)
      setToasts((prev) => [...prev.slice(-(MAX_TOASTS - 1)), { ...toast, key }])
      const timer = setTimeout(() => dismiss(key), toast.ttl)
      timers.current.set(key, timer)
    },
    [dismiss],
  )

  const pushUndo = useCallback(
    (entry: { label: string }) => {
      push({ kind: "action", label: entry.label, entryId: topEntryId(), ttl: ACTION_TTL_MS })
    },
    [push],
  )

  // Информационные тосты после Ctrl+Z / Ctrl+Shift+Z — что именно отменено.
  useEffect(
    () =>
      subscribeUndoHistory((event) => {
        if (event.type !== "undo" && event.type !== "redo") return
        const entry: UndoEntry = event.entry
        const action = entry.labelKey ? t(entry.labelKey) : null
        const label = action
          ? `${event.type === "undo" ? t("undoDone") : t("redoDone")}: ${action}`
          : event.type === "undo"
            ? t("undoDone")
            : t("redoDone")
        push({ kind: "info", label, entryId: null, ttl: INFO_TTL_MS })
      }),
    [t, push],
  )

  useEffect(() => {
    const timersMap = timers.current
    return () => {
      for (const timer of timersMap.values()) clearTimeout(timer)
      timersMap.clear()
    }
  }, [])

  return (
    <UndoContext.Provider value={{ pushUndo }}>
      {children}

      {/* Toast stack — bottom-centre, above mobile nav */}
      <div
        aria-live="polite"
        className="pointer-events-none fixed bottom-24 left-0 right-0 z-[200] flex flex-col items-center gap-2 px-4 md:bottom-6"
      >
        <AnimatePresence>
          {toasts.map((toast) => (
            <motion.div
              key={toast.key}
              initial={{ opacity: 0, y: 16, scale: 0.94 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 8, scale: 0.96 }}
              transition={{ type: "spring", stiffness: 400, damping: 30 }}
              className="pointer-events-auto relative flex items-center gap-3 overflow-hidden rounded-xl border border-border bg-popover px-4 py-2.5 shadow-2xl backdrop-blur-md"
            >
              <span className="text-sm text-foreground">{toast.label}</span>
              {toast.kind === "action" && (
                <button
                  onClick={() => {
                    if (toast.entryId !== null) undoUntilEntry(toast.entryId)
                    dismiss(toast.key)
                  }}
                  className="flex items-center gap-1.5 rounded-lg bg-primary/10 px-3 py-1 text-xs font-semibold text-primary transition-colors hover:bg-primary/20"
                >
                  <Undo2 className="h-3.5 w-3.5" />
                  {t("undoAction")}
                </button>
              )}
              <button
                onClick={() => dismiss(toast.key)}
                aria-label={t("close")}
                className="ml-1 rounded p-0.5 text-muted-foreground transition-colors hover:text-foreground"
              >
                ×
              </button>

              {/* Progress bar */}
              {toast.kind === "action" && (
                <motion.span
                  initial={{ scaleX: 1 }}
                  animate={{ scaleX: 0 }}
                  transition={{ duration: toast.ttl / 1000, ease: "linear" }}
                  className="absolute bottom-0 left-0 h-[2px] w-full origin-left rounded-full bg-primary/40"
                />
              )}
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
    </UndoContext.Provider>
  )
}

export function useUndo() {
  const ctx = useContext(UndoContext)
  if (!ctx) throw new Error("useUndo must be used inside UndoProvider")
  return ctx
}
