import { useEffect, useState } from "react"
import { motion, AnimatePresence } from "motion/react"
import { AlertTriangle } from "lucide-react"
import { onError } from "@/shared/lib/errors"
import { useI18n } from "@/shared/lib/i18n"

interface ErrorToast {
  id: string
  message: string
}

const TIMEOUT_MS = 6000

/**
 * Renders transient error toasts published via reportError()/guard().
 * Mount once at the app root.
 */
export function ErrorToaster() {
  const { t } = useI18n()
  const [toasts, setToasts] = useState<ErrorToast[]>([])

  useEffect(() => {
    return onError((message) => {
      const id = Math.random().toString(36).slice(2)
      setToasts((prev) => [...prev.slice(-2), { id, message }])
      setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id))
      }, TIMEOUT_MS)
    })
  }, [])

  const dismiss = (id: string) =>
    setToasts((prev) => prev.filter((t) => t.id !== id))

  return (
    <div
      aria-live="assertive"
      className="pointer-events-none fixed left-0 right-0 top-4 z-[300] flex flex-col items-center gap-2 px-4"
    >
      <AnimatePresence>
        {toasts.map((toast) => (
          <motion.div
            key={toast.id}
            initial={{ opacity: 0, y: -16, scale: 0.94 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -8, scale: 0.96 }}
            transition={{ type: "spring", stiffness: 400, damping: 30 }}
            className="pointer-events-auto flex max-w-md items-center gap-3 rounded-xl border border-destructive/40 bg-popover px-4 py-2.5 shadow-2xl backdrop-blur-md"
          >
            <AlertTriangle className="h-4 w-4 shrink-0 text-destructive" />
            <span className="text-sm text-foreground text-pretty">{toast.message}</span>
            <button
              onClick={() => dismiss(toast.id)}
              aria-label={t("close")}
              className="ml-1 rounded p-0.5 text-muted-foreground transition-colors hover:text-foreground"
            >
              ×
            </button>
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  )
}
