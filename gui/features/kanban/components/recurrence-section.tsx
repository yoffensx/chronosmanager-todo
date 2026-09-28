import { useI18n } from "@/shared/lib/i18n"
import type { Recurrence, Task } from "@/shared/lib/types"
import { cn } from "@/shared/lib/utils"
import { computeNextDue } from "@/shared/lib/recurrence"
import { formatDue } from "@/shared/lib/dates"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/shared/ui/select"
import { Input } from "@/shared/ui/input"
import { DatePicker } from "@/shared/ui/date-picker"

const RECURRENCES: Recurrence[] = ["none", "daily", "weekly", "monthly"]
// Monday-first display order; `day` is the JS getDay() value (0=Sun … 6=Sat).
const WEEKDAYS = [
  { day: 1, key: "wdMon" },
  { day: 2, key: "wdTue" },
  { day: 3, key: "wdWed" },
  { day: 4, key: "wdThu" },
  { day: 5, key: "wdFri" },
  { day: 6, key: "wdSat" },
  { day: 0, key: "wdSun" },
] as const

/** Редактор повторяемости задачи: режим, интервал, дни недели, конец серии, превью. */
export function RecurrenceSection({
  task,
  onChange,
}: {
  task: Task
  onChange: (patch: Partial<Task>) => void
}) {
  const { t, recurrenceLabel } = useI18n()

  return (
    <div className="flex flex-col gap-1.5">
      <label className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
        {t("recurrence")}
      </label>
      <Select
        value={task.recurrence}
        onValueChange={(v) => onChange({ recurrence: v as Recurrence })}
      >
        <SelectTrigger>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {RECURRENCES.map((r) => (
            <SelectItem key={r} value={r}>
              {recurrenceLabel(r)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>

      {task.recurrence !== "none" && (
        <div className="mt-1 flex flex-col gap-3">
          {!task.dueDate && (
            <p className="text-[11px] text-muted-foreground">{t("recurrenceNeedsDate")}</p>
          )}

          {/* Interval — "каждые N дн./нед./мес.". Hidden when daily uses weekdays. */}
          {!(task.recurrence === "daily" && task.recurrenceDays.length > 0) && (
            <div className="flex items-center gap-2">
              <span className="text-[11px] text-muted-foreground">{t("every")}</span>
              <Input
                type="number"
                min={1}
                max={99}
                value={task.recurrenceInterval}
                onChange={(e) => {
                  const n = Math.max(1, Math.min(99, Number.parseInt(e.target.value, 10) || 1))
                  onChange({ recurrenceInterval: n })
                }}
                className="h-8 w-16"
              />
              <span className="text-[11px] text-muted-foreground">
                {task.recurrence === "daily"
                  ? t("unitDays")
                  : task.recurrence === "weekly"
                    ? t("unitWeeks")
                    : t("unitMonths")}
              </span>
            </div>
          )}

          {/* Weekday selector — available for daily ("по будням") and weekly. */}
          {(task.recurrence === "daily" || task.recurrence === "weekly") && (
            <div className="flex flex-col gap-1.5">
              <span className="text-[11px] text-muted-foreground">{t("repeatOn")}</span>
              <div className="flex flex-wrap gap-1.5">
                {WEEKDAYS.map(({ day, key }) => {
                  const active = task.recurrenceDays.includes(day)
                  return (
                    <button
                      key={day}
                      type="button"
                      aria-pressed={active}
                      onClick={() => {
                        const next = active
                          ? task.recurrenceDays.filter((d) => d !== day)
                          : [...task.recurrenceDays, day]
                        onChange({ recurrenceDays: next })
                      }}
                      className={cn(
                        "h-8 w-9 rounded-md border text-xs font-medium transition-colors",
                        active
                          ? "border-primary bg-primary text-primary-foreground"
                          : "border-input text-muted-foreground hover:border-ring hover:text-foreground",
                      )}
                    >
                      {t(key)}
                    </button>
                  )
                })}
              </div>
            </div>
          )}

          {/* End condition: never / on a date / after N repetitions. */}
          <div className="flex flex-col gap-1.5">
            <span className="text-[11px] text-muted-foreground">{t("ends")}</span>
            <div className="flex flex-wrap items-center gap-2">
              <Select
                value={
                  task.recurrenceEnd ? "date" : task.recurrenceCount != null ? "count" : "never"
                }
                onValueChange={(mode) => {
                  if (mode === "never")
                    onChange({ recurrenceEnd: null, recurrenceCount: null })
                  else if (mode === "date")
                    onChange({
                      recurrenceEnd: task.dueDate ?? new Date().toISOString(),
                      recurrenceCount: null,
                    })
                  else
                    onChange({
                      recurrenceEnd: null,
                      recurrenceCount: task.recurrenceCount ?? 5,
                    })
                }}
              >
                <SelectTrigger className="h-8 w-40">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="never">{t("endNever")}</SelectItem>
                  <SelectItem value="date">{t("endOnDate")}</SelectItem>
                  <SelectItem value="count">{t("endAfter")}</SelectItem>
                </SelectContent>
              </Select>

              {task.recurrenceEnd && (
                <div className="min-w-40">
                  <DatePicker
                    value={task.recurrenceEnd}
                    placeholder={t("datePlaceholder")}
                    onChange={({ date }) =>
                      onChange({ recurrenceEnd: date })
                    }
                  />
                </div>
              )}

              {task.recurrenceCount != null && (
                <div className="flex items-center gap-2">
                  <Input
                    type="number"
                    min={1}
                    max={365}
                    value={task.recurrenceCount}
                    onChange={(e) => {
                      const n = Math.max(
                        1,
                        Math.min(365, Number.parseInt(e.target.value, 10) || 1),
                      )
                      onChange({ recurrenceCount: n })
                    }}
                    className="h-8 w-16"
                  />
                  <span className="text-[11px] text-muted-foreground">{t("occurrences")}</span>
                </div>
              )}
            </div>
          </div>

          {/* Live preview of the next occurrence (or a note that the series ends). */}
          {task.dueDate && (
            <p className="text-[11px] text-muted-foreground">
              {(() => {
                const next = computeNextDue(task)
                return next
                  ? `${t("nextOccurrence")}: ${formatDue(next.toISOString(), task.hasDueTime)}`
                  : t("seriesEnded")
              })()}
            </p>
          )}
        </div>
      )}
    </div>
  )
}
