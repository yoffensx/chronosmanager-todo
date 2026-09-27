/**
 * Lightweight undo stack exposed as a React context.
 *
 * Usage:
 *   const { pushUndo } = useUndo()
 *   pushUndo({ label: "Задача удалена", undo: () => store.restoreTask(id) })
 *
 * The UndoToast component must be mounted once at the root.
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

interface UndoEntry {
  id: string
  label: string
  undo: () => void
}

interface UndoContextValue {
  pushUndo: (entry: Omit<UndoEntry, "id">) => void
}

const UndoContext = createContext<UndoContextValue | null>(null)

const TIMEOUT_MS = 5000

export function UndoProvider({ children }: { children: ReactNode }) {
  const { t } = useI18n()
  const [toasts, setToasts] = useState<UndoEntry[]>([])
  const timers = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map())

  const dismiss = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id))
    const t = timers.current.get(id)
    if (t) {
      clearTimeout(t)
      timers.current.delete(id)
    }
  }, [])

  const pushUndo = useCallback(
    (entry: Omit<UndoEntry, "id">) => {
      const id = Math.random().toString(36).slice(2)
      setToasts((prev) => [...prev.slice(-3), { ...entry, id }])
      const timer = setTimeout(() => dismiss(id), TIMEOUT_MS)
      timers.current.set(id, timer)
    },
    [dismiss],
  )

  // Ctrl/Cmd + Z fires the most recent undo.
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
        // Don't interfere with text-input undo.
        const el = e.target as HTMLElement | null
        if (
          el?.tagName === "INPUT" ||
          el?.tagName === "TEXTAREA" ||
          el?.isContentEditable
        )
          return
        setToasts((prev) => {
          if (!prev.length) return prev
          const last = prev[prev.length - 1]
          last.undo()
          dismiss(last.id)
          return prev.filter((t) => t.id !== last.id)
        })
        e.preventDefault()
      }
    }
    window.addEventListener("keydown", handler)
    return () => window.removeEventListener("keydown", handler)
  }, [dismiss])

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
              key={toast.id}
              initial={{ opacity: 0, y: 16, scale: 0.94 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 8, scale: 0.96 }}
              transition={{ type: "spring", stiffness: 400, damping: 30 }}
              className="pointer-events-auto relative flex items-center gap-3 overflow-hidden rounded-xl border border-border bg-popover px-4 py-2.5 shadow-2xl backdrop-blur-md"
            >
              <span className="text-sm text-foreground">{toast.label}</span>
              <button
                onClick={() => {
                  toast.undo()
                  dismiss(toast.id)
                }}
                className="flex items-center gap-1.5 rounded-lg bg-primary/10 px-3 py-1 text-xs font-semibold text-primary transition-colors hover:bg-primary/20"
              >
                <Undo2 className="h-3.5 w-3.5" />
                {t("undoAction")}
              </button>
              <button
                onClick={() => dismiss(toast.id)}
                aria-label={t("close")}
                className="ml-1 rounded p-0.5 text-muted-foreground transition-colors hover:text-foreground"
              >
                ×
              </button>

              {/* Progress bar */}
              <motion.span
                initial={{ scaleX: 1 }}
                animate={{ scaleX: 0 }}
                transition={{ duration: TIMEOUT_MS / 1000, ease: "linear" }}
                className="absolute bottom-0 left-0 h-[2px] w-full origin-left rounded-full bg-primary/40"
              />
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
