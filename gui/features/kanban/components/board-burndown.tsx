import { lazy, Suspense, useMemo, useState } from "react"
import { useStore } from "@/shared/lib/store"
import { useShallow } from "zustand/react/shallow"
import { useI18n } from "@/shared/lib/i18n"
import { TrendingDown, ChevronDown, ChevronUp } from "lucide-react"
import { cn } from "@/shared/lib/utils"

// Recharts и вычисление данных живут в burndown-chart.tsx: chunk грузится
// только при первом раскрытии, а в свёрнутом состоянии виджет не держит
// ни подписок на задачи, ни невидимого SVG-графика.
const BurndownChart = lazy(() => import("./burndown-chart").then((m) => ({ default: m.BurndownChart })))

export function BoardBurndown({ boardId }: { boardId: string }) {
  const { t } = useI18n()
  // useShallow: без него filter в селекторе возвращал бы новый массив на
  // каждую мутацию стора и перерисовывал виджет каждый раз.
  const columns = useStore(useShallow((s) => s.columns.filter((c) => c.boardId === boardId)))
  const colIds = useMemo(() => new Set(columns.map((c) => c.id)), [columns])
  // Примитивный селектор: перерисовка только при появлении/исчезновении
  // задач доски.
  const hasBoardTasks = useStore((s) => s.tasks.some((t) => colIds.has(t.columnId)))
  const [isOpen, setIsOpen] = useState(false)

  if (!hasBoardTasks) return null

  return (
    <div className="mx-4 md:mx-6 mb-2 mt-4 rounded-xl border border-border bg-card/40 backdrop-blur overflow-hidden shadow-sm transition-all duration-300">
      <button
        onClick={() => setIsOpen(!isOpen)}
        className="flex w-full items-center justify-between px-4 py-2 hover:bg-muted/30 transition-colors"
      >
        <div className="flex items-center gap-2 text-sm font-medium text-muted-foreground">
          <TrendingDown className="h-4 w-4 text-emerald-500" />
          {t("burndownChart") || "Burndown Chart"}
        </div>
        {isOpen ? <ChevronUp className="h-4 w-4 text-muted-foreground" /> : <ChevronDown className="h-4 w-4 text-muted-foreground" />}
      </button>

      <div className={cn(
        "transition-all duration-300 ease-in-out px-4",
        isOpen ? "h-[220px] pb-4 opacity-100" : "h-0 opacity-0 overflow-hidden"
      )}>
        {isOpen && (
          <Suspense
            fallback={
              <div className="flex h-full items-center justify-center text-xs text-muted-foreground">
                {t("loading")}
              </div>
            }
          >
            <BurndownChart colIds={colIds} />
          </Suspense>
        )}
      </div>
    </div>
  )
}
