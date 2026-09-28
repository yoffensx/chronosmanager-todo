"use client"

import { useEffect, useRef, useState } from "react"
import { Clock, X } from "lucide-react"
import { cn } from "@/shared/lib/utils"
import { useI18n } from "@/shared/lib/i18n"
import { Popover, PopoverContent, PopoverTrigger } from "@/shared/ui/popover"

const ITEM_H = 44 // px height of a single wheel row
const VISIBLE = 5 // odd number of visible rows (center is the selection)
const PAD = Math.floor(VISIBLE / 2) * ITEM_H

const HOURS = Array.from({ length: 24 }, (_, i) => i)
const MINUTES = Array.from({ length: 60 }, (_, i) => i)

const pad2 = (n: number) => String(n).padStart(2, "0")

/** Split "HH:mm" into [h, m]; falls back to [9, 0]. */
function parseHM(hm: string | null): [number, number] {
  if (!hm) return [9, 0]
  const [h, m] = hm.split(":").map((x) => Number.parseInt(x, 10))
  return [Number.isFinite(h) ? h : 9, Number.isFinite(m) ? m : 0]
}

/**
 * A single iOS-style scrollable wheel column. Uses native scroll-snap for the
 * physical feel and reports the centered value once scrolling settles.
 */
function WheelColumn({
  values,
  value,
  onChange,
  ariaLabel,
  className,
}: {
  values: number[]
  value: number
  onChange: (v: number) => void
  ariaLabel: string
  className?: string
}) {
  const ref = useRef<HTMLDivElement>(null)
  const settleTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const idx = Math.max(0, values.indexOf(value))

  // Pointer-drag ("grab and pull") state.
  const drag = useRef({
    active: false,
    startY: 0,
    startScroll: 0,
    lastY: 0,
    lastT: 0,
    velocity: 0,
    moved: false,
  })
  const momentum = useRef<number | null>(null)

  // Keep the wheel aligned to the external value without fighting user scroll.
  useEffect(() => {
    const el = ref.current
    if (!el || drag.current.active) return
    const current = Math.round(el.scrollTop / ITEM_H)
    if (current !== idx) el.scrollTop = idx * ITEM_H
  }, [idx])

  const clampIndex = (i: number) => Math.max(0, Math.min(values.length - 1, i))

  const commitNearest = () => {
    const el = ref.current
    if (!el) return
    const i = clampIndex(Math.round(el.scrollTop / ITEM_H))
    el.scrollTo({ top: i * ITEM_H, behavior: "smooth" })
    if (values[i] !== value) onChange(values[i])
  }

  const handleScroll = () => {
    const el = ref.current
    if (!el || drag.current.active) return
    if (settleTimer.current) clearTimeout(settleTimer.current)
    settleTimer.current = setTimeout(() => {
      const i = clampIndex(Math.round(el.scrollTop / ITEM_H))
      if (values[i] !== value) onChange(values[i])
    }, 90)
  }

  const stopMomentum = () => {
    if (momentum.current != null) cancelAnimationFrame(momentum.current)
    momentum.current = null
  }

  const runMomentum = () => {
    const el = ref.current
    if (!el) return
    let v = drag.current.velocity // px per ms
    const step = () => {
      if (!el || Math.abs(v) < 0.02) {
        commitNearest()
        return
      }
      el.scrollTop -= v * 16
      v *= 0.92 // friction
      momentum.current = requestAnimationFrame(step)
    }
    momentum.current = requestAnimationFrame(step)
  }

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = ref.current
    if (!el) return
    stopMomentum()
    el.setPointerCapture(e.pointerId)
    drag.current = {
      active: true,
      startY: e.clientY,
      startScroll: el.scrollTop,
      lastY: e.clientY,
      lastT: performance.now(),
      velocity: 0,
      moved: false,
    }
  }

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = ref.current
    const d = drag.current
    if (!el || !d.active) return
    const dy = e.clientY - d.startY
    if (Math.abs(dy) > 3) d.moved = true
    el.scrollTop = d.startScroll - dy
    const now = performance.now()
    const dt = now - d.lastT
    if (dt > 0) d.velocity = (e.clientY - d.lastY) / dt // px per ms (up = positive)
    d.lastY = e.clientY
    d.lastT = now
  }

  const endDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = ref.current
    const d = drag.current
    if (!el || !d.active) return
    d.active = false
    try {
      el.releasePointerCapture(e.pointerId)
    } catch {
      /* pointer already released */
    }
    if (Math.abs(d.velocity) > 0.05) runMomentum()
    else commitNearest()
  }

  return (
    <div
      ref={ref}
      role="listbox"
      aria-label={ariaLabel}
      onScroll={handleScroll}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      className={cn(
        "no-scrollbar relative cursor-grab touch-none select-none overflow-y-auto overscroll-contain active:cursor-grabbing",
        className,
      )}
      style={{ height: VISIBLE * ITEM_H }}
    >
      <div style={{ height: PAD }} aria-hidden />
      {values.map((v) => {
        const active = v === value
        const dist = Math.abs(v - value)
        return (
          <button
            key={v}
            type="button"
            onClick={() => {
              // Ignore the click that ends a drag gesture.
              if (drag.current.moved) return
              onChange(v)
            }}
            className={cn(
              "flex w-full items-center justify-center tabular-nums transition-all",
              active
                ? "text-2xl font-semibold text-foreground"
                : "text-xl text-muted-foreground",
              dist === 1 && "opacity-70",
              dist === 2 && "opacity-40",
              dist > 2 && "opacity-25",
            )}
            style={{ height: ITEM_H }}
          >
            {pad2(v)}
          </button>
        )
      })}
      <div style={{ height: PAD }} aria-hidden />
    </div>
  )
}

/** Read-only clock face showing the currently editing bound. */
function WheelGroup({
  hm,
  onChange,
}: {
  hm: string
  onChange: (hm: string) => void
}) {
  const { t } = useI18n()
  const [h, m] = parseHM(hm)
  return (
    <div className="relative flex w-full items-stretch justify-center">
      {/* Center selection band */}
      <div
        className="pointer-events-none absolute inset-x-2 z-0 rounded-lg bg-accent"
        style={{ top: PAD, height: ITEM_H }}
        aria-hidden
      />
      <div className="relative z-10 flex w-full items-center">
        <WheelColumn
          className="flex-1"
          values={HOURS}
          value={h}
          onChange={(nh) => onChange(`${pad2(nh)}:${pad2(m)}`)}
          ariaLabel={t("hours")}
        />
        <span className="pointer-events-none px-1 text-2xl font-semibold text-muted-foreground">:</span>
        <WheelColumn
          className="flex-1"
          values={MINUTES}
          value={m}
          onChange={(nm) => onChange(`${pad2(h)}:${pad2(nm)}`)}
          ariaLabel={t("minutes")}
        />
      </div>
    </div>
  )
}

/**
 * Time picker with an iOS-timer-style wheel. Emits "HH:mm" strings for the
 * start and (optional) end of a range. `start === null` means "no time set".
 */
export function TimePicker({
  start,
  end,
  disabled = false,
  onChange,
}: {
  start: string | null
  end: string | null
  disabled?: boolean
  onChange: (start: string | null, end: string | null) => void
}) {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  const [editing, setEditing] = useState<"start" | "end">("start")

  const label = start ? (end ? `${start} – ${end}` : start) : t("addTime")

  const editingValue = editing === "start" ? (start ?? "09:00") : (end ?? start ?? "10:00")

  const handleWheel = (hm: string) => {
    if (editing === "start") onChange(hm, end)
    else onChange(start ?? "09:00", hm)
  }

  return (
    <Popover
      open={open}
      onOpenChange={(o) => {
        if (disabled) return
        setOpen(o)
        if (o) setEditing("start")
      }}
    >
      <PopoverTrigger asChild>
        <button
          type="button"
          disabled={disabled}
          title={disabled ? t("needDateFirst") : undefined}
          className={cn(
            "flex h-9 w-full items-center gap-2 rounded-md border border-input bg-background px-3 text-sm outline-none transition-colors hover:border-ring focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50",
            !start && "text-muted-foreground",
          )}
        >
          <Clock className="h-4 w-4 shrink-0 text-muted-foreground" />
          <span className="truncate font-mono">{label}</span>
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[16rem] p-3">
        <div className="flex flex-col gap-3">
          {/* Segmented control: which bound the wheel edits */}
          <div className="grid grid-cols-2 gap-1 rounded-lg bg-muted p-1">
            <button
              type="button"
              onClick={() => setEditing("start")}
              className={cn(
                "flex flex-col items-center rounded-md py-1.5 text-xs transition-colors",
                editing === "start"
                  ? "bg-background text-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <span className="uppercase tracking-wide opacity-70">{t("timeFrom")}</span>
              <span className="font-mono text-sm font-semibold">{start ?? "09:00"}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                if (!end) onChange(start ?? "09:00", start ?? "10:00")
                setEditing("end")
              }}
              className={cn(
                "flex flex-col items-center rounded-md py-1.5 text-xs transition-colors",
                editing === "end"
                  ? "bg-background text-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <span className="uppercase tracking-wide opacity-70">{t("timeTo")}</span>
              <span className="font-mono text-sm font-semibold">
                {end ?? t("setEndTime")}
              </span>
            </button>
          </div>

          <WheelGroup hm={editingValue} onChange={handleWheel} />

          <div className="flex items-center justify-between border-t border-border pt-2">
            <button
              type="button"
              onClick={() => {
                onChange(null, null)
                setOpen(false)
              }}
              className="flex items-center gap-1.5 rounded-md px-2 py-1 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            >
              <X className="h-3.5 w-3.5" />
              {t("removeTime")}
            </button>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="rounded-md bg-primary px-3 py-1 text-xs font-medium text-primary-foreground transition-opacity hover:opacity-90"
            >
              {t("done")}
            </button>
          </div>
        </div>
      </PopoverContent>
    </Popover>
  )
}
