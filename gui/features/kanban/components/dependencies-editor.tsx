import { Plus, X } from "lucide-react"
import { useStore } from "@/shared/lib/store"
import { useShallow } from "zustand/react/shallow"
import { useI18n } from "@/shared/lib/i18n"
import type { Task } from "@/shared/lib/types"
import { cn } from "@/shared/lib/utils"
import { isActiveTask } from "@/shared/lib/types"
import { Popover, PopoverContent, PopoverTrigger } from "@/shared/ui/popover"

export function DependenciesEditor({ task }: { task: Task }) {
  const { t } = useI18n()
  const updateTask = useStore((s) => s.updateTask)
  const boardTasks = useStore(
    useShallow((s) =>
      s.tasks.filter((t) => t.boardId === task.boardId && t.id !== task.id && isActiveTask(t))
    )
  )
  const activeDeps = useStore(
    useShallow((s) => s.tasks.filter((t) => task.dependencyIds?.includes(t.id)))
  )

  const toggleDependency = (depId: string) => {
    const currentDeps = task.dependencyIds ?? []
    const has = currentDeps.includes(depId)
    const next = has
      ? currentDeps.filter((id) => id !== depId)
      : [...currentDeps, depId]
    updateTask(task.id, { dependencyIds: next })
  }

  return (
    <div className="flex flex-col gap-1.5">
      <label className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
        {t("blockedBy")}
      </label>
      <div className="flex flex-wrap items-center gap-1.5">
        {activeDeps.map((d) => (
          <span
            key={d.id}
            className={cn(
              "inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-medium border transition-colors",
              d.completedAt
                ? "bg-emerald-500/10 text-emerald-500 border-emerald-500/20"
                : "bg-amber-500/10 text-amber-500 border-amber-500/20 shadow-[0_0_8px_rgba(245,158,11,0.05)]"
            )}
          >
            <span className={cn("h-1.5 w-1.5 rounded-full shrink-0", d.completedAt ? "bg-emerald-500" : "bg-amber-500")} />
            <span className="max-w-[120px] truncate">{d.title}</span>
            <button onClick={() => toggleDependency(d.id)} aria-label="Remove blocker">
              <X className="h-3.5 w-3.5 hover:text-foreground" />
            </button>
          </span>
        ))}

        <Popover>
          <PopoverTrigger asChild>
            <button className="inline-flex items-center gap-1 rounded-full border border-dashed border-border px-2.5 py-0.5 text-[11px] text-muted-foreground transition-colors hover:border-foreground hover:text-foreground">
              <Plus className="h-3 w-3" />
              {t("blockedBy").replace(":", "")}
            </button>
          </PopoverTrigger>
          <PopoverContent align="start" className="w-64 max-h-60 overflow-y-auto p-1.5">
            {boardTasks.length === 0 ? (
              <div className="p-2 text-xs text-muted-foreground text-center">{t("noOtherTasks")}</div>
            ) : (
              <div className="flex flex-col gap-0.5">
                {boardTasks.map((t) => (
                  <button
                    key={t.id}
                    onClick={() => toggleDependency(t.id)}
                    className="flex items-center gap-2 rounded-md px-2 py-1.5 text-xs transition-colors hover:bg-accent w-full"
                  >
                    <span className={cn("h-1.5 w-1.5 rounded-full shrink-0", t.completedAt ? "bg-emerald-500" : "bg-amber-500")} />
                    <span className="flex-1 text-left truncate">{t.title}</span>
                    {task.dependencyIds?.includes(t.id) && (
                      <span className="text-primary text-[10px]">✓</span>
                    )}
                  </button>
                ))}
              </div>
            )}
          </PopoverContent>
        </Popover>
      </div>
    </div>
  )
}
