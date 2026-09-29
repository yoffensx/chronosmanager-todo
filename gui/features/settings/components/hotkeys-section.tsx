import { useEffect, useRef, useState } from "react"
import { Plus, RotateCcw, X } from "lucide-react"
import {
  HOTKEY_ACTIONS,
  bindingFromEvent,
  formatBinding,
  useHotkeys,
  type Binding,
  type HotkeyAction,
} from "@/shared/lib/hotkeys"
import { useI18n } from "@/shared/lib/i18n"
import { cn } from "@/shared/lib/utils"

/** Что именно записываем: перезапись слота index или добавление нового. */
interface Recording {
  id: HotkeyAction
  index: number
  adding: boolean
}

/**
 * Список действий с их горячими клавишами. У действия может быть несколько
 * привязок (чипы): клик по чипу перезаписывает его, «+» добавляет
 * альтернативную комбинацию, «×» удаляет. Клик по клавише переводит строку
 * в режим записи: следующая нажатая комбинация становится привязкой.
 */
export function HotkeysSection() {
  const { t } = useI18n()
  const { bindings, setBinding, addBinding, removeBinding, resetOne, conflicts } = useHotkeys()
  const [recording, setRecording] = useState<Recording | null>(null)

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
      if (recording.adding) addBinding(recording.id, binding)
      else setBinding(recording.id, binding, recording.index)
      setRecording(null)
    }
    window.addEventListener("keydown", onKeyDown, { capture: true })
    return () => window.removeEventListener("keydown", onKeyDown, { capture: true })
  }, [recording, setBinding, addBinding])

  return (
    <div className="flex flex-col divide-y divide-border/60 overflow-hidden rounded-xl border border-border">
      {HOTKEY_ACTIONS.map((action) => {
        const list = bindings[action.id] ?? []
        const rowConflict = list.some((b) => conflicts(action.id, b).length > 0)
        return (
          <div
            key={action.id}
            className="flex items-center gap-3 bg-surface px-4 py-2.5"
          >
            <span className="flex-1 text-sm">{t(action.labelKey)}</span>

            {rowConflict && !(recording?.id === action.id) && (
              <span className="rounded-md bg-destructive/15 px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-destructive">
                {t("conflict")}
              </span>
            )}

            <div className="flex items-center gap-1.5">
              {list.map((binding, index) => (
                <BindingChip
                  key={`${binding.code}-${binding.mod ? "m" : ""}${binding.shift ? "s" : ""}${binding.alt ? "a" : ""}-${index}`}
                  binding={binding}
                  recording={
                    recording?.id === action.id && !recording.adding && recording.index === index
                  }
                  conflict={conflicts(action.id, binding).length > 0}
                  removable
                  onRecord={() =>
                    setRecording(
                      recording?.id === action.id && !recording.adding && recording.index === index
                        ? null
                        : { id: action.id, index, adding: false },
                    )
                  }
                  onRemove={() => {
                    removeBinding(action.id, index)
                    setRecording(null)
                  }}
                />
              ))}
              <BindingChip
                binding={null}
                recording={recording?.id === action.id && recording.adding}
                conflict={false}
                removable={false}
                addLabel={t("addHotkey")}
                onRecord={() =>
                  setRecording(
                    recording?.id === action.id && recording.adding
                      ? null
                      : { id: action.id, index: list.length, adding: true },
                  )
                }
                onRemove={() => {}}
              />
            </div>

            <button
              onClick={() => {
                resetOne(action.id)
                setRecording(null)
              }}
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

function BindingChip({
  binding,
  recording,
  conflict,
  removable,
  addLabel,
  onRecord,
  onRemove,
}: {
  /** null — чип «добавить комбинацию». */
  binding: Binding | null
  recording: boolean
  conflict: boolean
  removable: boolean
  addLabel?: string
  onRecord: () => void
  onRemove: () => void
}) {
  const ref = useRef<HTMLButtonElement>(null)
  const { t } = useI18n()

  // Blur while recording so the button doesn't swallow the captured keys.
  useEffect(() => {
    if (recording) ref.current?.blur()
  }, [recording])

  if (binding === null) {
    return (
      <button
        ref={ref}
        onClick={onRecord}
        title={addLabel}
        aria-label={addLabel}
        className={cn(
          "press flex h-[26px] w-[26px] items-center justify-center rounded-lg border border-dashed text-muted-foreground transition-colors",
          recording
            ? "animate-pulse border-primary bg-primary/10 text-primary"
            : "border-border hover:border-primary/50 hover:text-foreground",
        )}
      >
        <Plus className="h-3.5 w-3.5" />
      </button>
    )
  }

  return (
    <span className="relative inline-flex items-center">
      <button
        ref={ref}
        onClick={onRecord}
        className={cn(
          "press min-w-[5.5rem] rounded-lg border px-3 py-1.5 text-center font-mono text-xs transition-colors",
          recording
            ? "animate-pulse border-primary bg-primary/10 text-primary"
            : conflict
              ? "border-destructive/50 bg-destructive/5 text-foreground"
              : "border-border bg-card text-foreground hover:border-primary/50",
        )}
      >
        {recording ? t("pressKeys") : formatBinding(binding)}
      </button>
      {removable && !recording && (
        <button
          onClick={onRemove}
          aria-label={t("delete")}
          title={t("delete")}
          className="absolute -right-1.5 -top-1.5 flex h-4 w-4 items-center justify-center rounded-full border border-border bg-card text-muted-foreground opacity-50 transition-opacity hover:text-destructive hover:opacity-100"
        >
          <X className="h-2.5 w-2.5" />
        </button>
      )}
    </span>
  )
}
