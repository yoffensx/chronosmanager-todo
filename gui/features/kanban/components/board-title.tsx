import { useEffect, useRef, useState } from "react"
import { useI18n } from "@/shared/lib/i18n"
import { Input } from "@/shared/ui/input"

/**
 * Board title that becomes an inline editor on long-press (mobile) or
 * double-click (desktop), so the board can be renamed straight from the header.
 */
export function BoardTitle({
  name,
  onRename,
}: {
  name: string
  onRename: (name: string) => void
}) {
  const { t } = useI18n()
  const [editing, setEditing] = useState(false)
  const [value, setValue] = useState(name)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const startPos = useRef<{ x: number; y: number } | null>(null)

  useEffect(() => {
    setValue(name)
  }, [name])

  const clearTimer = () => {
    if (timer.current) {
      clearTimeout(timer.current)
      timer.current = null
    }
  }

  const commit = () => {
    const trimmed = value.trim()
    onRename(trimmed || name)
    if (!trimmed) setValue(name)
    setEditing(false)
  }

  if (editing) {
    return (
      <Input
        autoFocus
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onFocus={(e) => e.target.select()}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing || e.keyCode === 229) return
          if (e.key === "Enter") commit()
          if (e.key === "Escape") {
            setValue(name)
            setEditing(false)
          }
        }}
        className="h-9 max-w-[min(60vw,20rem)] text-base font-bold md:text-lg"
      />
    )
  }

  return (
    <h1
      onPointerDown={(e) => {
        startPos.current = { x: e.clientX, y: e.clientY }
        clearTimer()
        timer.current = setTimeout(() => setEditing(true), 500)
      }}
      onPointerMove={(e) => {
        if (!startPos.current) return
        const dx = Math.abs(e.clientX - startPos.current.x)
        const dy = Math.abs(e.clientY - startPos.current.y)
        if (dx > 8 || dy > 8) clearTimer()
      }}
      onPointerUp={clearTimer}
      onPointerLeave={clearTimer}
      onPointerCancel={clearTimer}
      onDoubleClick={() => setEditing(true)}
      title={t("renameHint")}
      className="cursor-text select-none truncate text-base font-bold tracking-tight md:text-lg"
    >
      {name}
    </h1>
  )
}
