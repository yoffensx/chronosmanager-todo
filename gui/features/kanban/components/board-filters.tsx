"use client"

import { isPast, isToday } from "date-fns"
import { Filter, X } from "lucide-react"
import { useStore } from "@/shared/lib/store"
import { useI18n, type TranslationKey } from "@/shared/lib/i18n"
import { PRIORITY_ORDER, type Priority, type Task } from "@/shared/lib/types"
import { cn } from "@/shared/lib/utils"
import { Button } from "@/shared/ui/button"
import { Popover, PopoverContent, PopoverTrigger } from "@/shared/ui/popover"
import { priorityColor } from "@/features/kanban/components/priority-badge"

export interface BoardFilters {
  search: string
  priorities: Priority[]
  labelIds: string[]
  due: "all" | "overdue" | "today" | "none"
  hideCompleted: boolean
}

export const EMPTY_FILTERS: BoardFilters = {
  search: "",
  priorities: [],
  labelIds: [],
  due: "all",
  hideCompleted: false,
}

export function countActiveFilters(f: BoardFilters): number {
  return (
    (f.search ? 1 : 0) +
    f.priorities.length +
    f.labelIds.length +
    (f.due !== "all" ? 1 : 0) +
    (f.hideCompleted ? 1 : 0)
  )
}

export function applyFilters(tasks: Task[], f: BoardFilters): Task[] {
  return tasks.filter((t) => {
    if (f.search) {
      const q = f.search.toLowerCase()
      if (!t.title.toLowerCase().includes(q) && !t.description.toLowerCase().includes(q)) {
        return false
      }
    }
    if (f.priorities.length > 0 && !f.priorities.includes(t.priority)) return false
    if (
      f.labelIds.length > 0 &&
      !f.labelIds.some((id) => t.labelIds.includes(id))
    )
      return false
    if (f.hideCompleted && t.completedAt) return false
    if (f.due === "none" && t.dueDate) return false
    if (f.due === "overdue") {
      if (!t.dueDate || t.completedAt) return false
      const d = new Date(t.dueDate)
      if (!isPast(d) || isToday(d)) return false
    }
    if (f.due === "today") {
      if (!t.dueDate) return false
      if (!isToday(new Date(t.dueDate))) return false
    }
    return true
  })
}

const DUE_OPTIONS: { value: BoardFilters["due"]; labelKey: TranslationKey }[] = [
  { value: "all", labelKey: "all" },
  { value: "overdue", labelKey: "overduePlural" },
  { value: "today", labelKey: "today" },
  { value: "none", labelKey: "noDeadline" },
]

const PRIORITIES = Object.keys(PRIORITY_ORDER) as Priority[]

export function BoardFiltersButton({
  filters,
  onChange,
}: {
  filters: BoardFilters
  onChange: (f: BoardFilters) => void
}) {
  const labels = useStore((s) => s.labels)
  const { t, priorityLabel } = useI18n()
  const active = countActiveFilters(filters)

  const togglePriority = (p: Priority) =>
    onChange({
      ...filters,
      priorities: filters.priorities.includes(p)
        ? filters.priorities.filter((x) => x !== p)
        : [...filters.priorities, p],
    })

  const toggleLabel = (id: string) =>
    onChange({
      ...filters,
      labelIds: filters.labelIds.includes(id)
        ? filters.labelIds.filter((x) => x !== id)
        : [...filters.labelIds, id],
    })

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          className="h-10 gap-1.5 px-4 text-sm md:h-8 md:px-3"
        >
          <Filter className="h-3.5 w-3.5" />
          {t("filters")}
          {active > 0 && (
            <span className="flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 font-mono text-[10px] text-primary-foreground">
              {active}
            </span>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        className="w-[calc(100vw-1.5rem)] max-w-sm p-4 md:w-72 md:p-3"
      >
        <div className="flex flex-col gap-5 md:gap-4">
          <section className="flex flex-col gap-2 md:gap-1.5">
            <h4 className="text-sm font-medium uppercase tracking-wide text-muted-foreground md:text-xs">
              {t("priority")}
            </h4>
            <div className="flex flex-col gap-2 md:flex-row md:flex-wrap md:gap-1.5">
              {PRIORITIES.map((p) => (
                <button
                  key={p}
                  onClick={() => togglePriority(p)}
                  className={cn(
                    "flex items-center gap-2 rounded-full border px-4 py-2.5 text-sm transition-colors md:gap-1.5 md:px-2.5 md:py-1 md:text-xs",
                    filters.priorities.includes(p)
                      ? "border-primary bg-primary/10 text-foreground"
                      : "border-border text-muted-foreground hover:text-foreground",
                  )}
                >
                  <span
                    className="h-2 w-2 rounded-full"
                    style={{ backgroundColor: priorityColor(p) }}
                  />
                  {priorityLabel(p)}
                </button>
              ))}
            </div>
          </section>

          {labels.length > 0 && (
            <section className="flex flex-col gap-2 md:gap-1.5">
              <h4 className="text-sm font-medium uppercase tracking-wide text-muted-foreground md:text-xs">
                {t("labels")}
              </h4>
              <div className="flex flex-col gap-2 md:flex-row md:flex-wrap md:gap-1.5">
                {labels.map((l) => (
                  <button
                    key={l.id}
                    onClick={() => toggleLabel(l.id)}
                    className={cn(
                      "rounded-full border px-4 py-2.5 text-left text-sm transition-colors md:px-2.5 md:py-1 md:text-center md:text-xs",
                      filters.labelIds.includes(l.id)
                        ? "border-transparent"
                        : "border-border text-muted-foreground hover:text-foreground",
                    )}
                    style={
                      filters.labelIds.includes(l.id)
                        ? { backgroundColor: `${l.color}22`, color: l.color }
                        : undefined
                    }
                  >
                    {l.name}
                  </button>
                ))}
              </div>
            </section>
          )}

          <section className="flex flex-col gap-2 md:gap-1.5">
            <h4 className="text-sm font-medium uppercase tracking-wide text-muted-foreground md:text-xs">
              {t("deadline")}
            </h4>
            <div className="flex flex-col gap-2 md:flex-row md:flex-wrap md:gap-1.5">
              {DUE_OPTIONS.map((o) => (
                <button
                  key={o.value}
                  onClick={() => onChange({ ...filters, due: o.value })}
                  className={cn(
                    "rounded-full border px-4 py-2.5 text-left text-sm transition-colors md:px-2.5 md:py-1 md:text-center md:text-xs",
                    filters.due === o.value
                      ? "border-primary bg-primary/10 text-foreground"
                      : "border-border text-muted-foreground hover:text-foreground",
                  )}
                >
                  {t(o.labelKey)}
                </button>
              ))}
            </div>
          </section>

          <label className="flex cursor-pointer items-center gap-2.5 py-1 text-base md:gap-2 md:py-0 md:text-sm">
            <input
              type="checkbox"
              checked={filters.hideCompleted}
              onChange={(e) =>
                onChange({ ...filters, hideCompleted: e.target.checked })
              }
              className="h-5 w-5 accent-[var(--primary)] md:h-4 md:w-4"
            />
            {t("hideCompleted")}
          </label>

          {active > 0 && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => onChange(EMPTY_FILTERS)}
              className="justify-start text-muted-foreground"
            >
              <X className="h-3.5 w-3.5" />
              {t("resetFilters")}
            </Button>
          )}
        </div>
      </PopoverContent>
    </Popover>
  )
}
