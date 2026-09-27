import { useEffect, useRef, useState } from "react"
import { RotateCcw } from "lucide-react"
import {
  HOTKEY_ACTIONS,
  bindingFromEvent,
  formatBinding,
  useHotkeys,
  type HotkeyAction,
} from "@/shared/lib/hotkeys"
import { useI18n } from "@/shared/lib/i18n"
import { cn } from "@/shared/lib/utils"

/**
 * Список действий с их горячими клавишами. Клик по клавише переводит строку
 * в режим записи: следующая нажатая комбинация становится новой привязкой.
 */
export function HotkeysSection() {
  const { t } = useI18n()
  const { bindings, setBinding, resetOne, conflicts } = useHotkeys()
  const [recording, setRecording] = useState<HotkeyAction | null>(null)

  // Capture the next keystroke while recording, then commit it as the binding.
  useEffect(() => {
    if (!recording) return
    const onKeyDown = (e: KeyboardEvent) => {
      e.preventDefault()
      e.stopPropagation()
      if (e.key === "Escape") {
        setRecording(null)
        return
      }
      const binding = bindingFromEvent(e)
      if (!binding) return // pure modifier press — keep waiting
      setBinding(recording, binding)
      setRecording(null)
    }
    window.addEventListener("keydown", onKeyDown, { capture: true })
    return () => window.removeEventListener("keydown", onKeyDown, { capture: true })
  }, [recording, setBinding])

  return (
    <div className="flex flex-col divide-y divide-border/60 overflow-hidden rounded-xl border border-border">
      {HOTKEY_ACTIONS.map((action) => {
        const binding = bindings[action.id]
        const hasConflict = conflicts(action.id, binding).length > 0
        const isRecording = recording === action.id
        return (
          <div
            key={action.id}
            className="flex items-center gap-3 bg-surface px-4 py-2.5"
          >
            <span className="flex-1 text-sm">{t(action.labelKey)}</span>

            {hasConflict && !isRecording && (
              <span className="rounded-md bg-destructive/15 px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-destructive">
                {t("conflict")}
              </span>
            )}

            <KeyButton
              recording={isRecording}
              conflict={hasConflict}
              label={isRecording ? t("pressKeys") : formatBinding(binding)}
              onClick={() => setRecording(isRecording ? null : action.id)}
            />

            <button
              onClick={() => resetOne(action.id)}
              className="press rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
              aria-label={`${t("reset")}: ${t(action.labelKey)}`}
              title={t("reset")}
            >
              <RotateCcw className="h-3.5 w-3.5" />
            </button>
          </div>
        )
      })}
    </div>
  )
}

function KeyButton({
  recording,
  conflict,
  label,
  onClick,
}: {
  recording: boolean
  conflict: boolean
  label: string
  onClick: () => void
}) {
  const ref = useRef<HTMLButtonElement>(null)

  // Blur while recording so the button doesn't swallow the captured keys.
  useEffect(() => {
    if (recording) ref.current?.blur()
  }, [recording])

  return (
    <button
      ref={ref}
      onClick={onClick}
      className={cn(
        "press min-w-[5.5rem] rounded-lg border px-3 py-1.5 text-center font-mono text-xs transition-colors",
        recording
          ? "animate-pulse border-primary bg-primary/10 text-primary"
          : conflict
            ? "border-destructive/50 bg-destructive/5 text-foreground"
            : "border-border bg-card text-foreground hover:border-primary/50",
      )}
    >
      {label}
    </button>
  )
}
