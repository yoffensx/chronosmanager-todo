import { useMemo, useState } from "react"
import { useStore } from "@/shared/lib/store"
import { useI18n } from "@/shared/lib/i18n"
import {
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer
} from "recharts"
import { format, subDays, startOfDay, isBefore, isAfter, addDays, isSameDay } from "date-fns"
import { TrendingDown, ChevronDown, ChevronUp } from "lucide-react"
import { cn } from "@/shared/lib/utils"

export function BoardBurndown({ boardId }: { boardId: string }) {
  const { t } = useI18n()
  const columns = useStore((s) => s.columns).filter((c) => c.boardId === boardId)
  const allTasks = useStore((s) => s.tasks)
  const [isOpen, setIsOpen] = useState(false)

  const data = useMemo(() => {
    const colIds = new Set(columns.map(c => c.id))
    const boardTasks = allTasks.filter(t => colIds.has(t.columnId))

    if (boardTasks.length === 0) return []

    // Time window: last 14 days up to today
    const now = new Date()
    const days = 14
    const chartData = []

    for (let i = days; i >= 0; i--) {
      const targetDate = startOfDay(subDays(now, i))
      const targetDateEnd = startOfDay(addDays(targetDate, 1))
      
      // Calculate how many tasks were active (created before/on this day, not completed or completed after this day)
      let remaining = 0
      for (const task of boardTasks) {
        const createdDate = startOfDay(new Date(task.createdAt))
        if (isBefore(createdDate, targetDateEnd)) {
          // It existed on this day
          if (!task.completedAt) {
            remaining++
          } else {
            const completedDate = startOfDay(new Date(task.completedAt))
            // If it was completed AFTER this day, it was still remaining
            if (isAfter(completedDate, targetDate) || !isBefore(completedDate, targetDateEnd) && !isSameDay(completedDate, targetDate)) {
              remaining++
            }
          }
        }
      }

      chartData.push({
        date: format(targetDate, "MMM dd"),
        remaining
      })
    }
    return chartData
  }, [allTasks, columns])

  if (data.length === 0) return null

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
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart data={data} margin={{ top: 10, right: 10, left: -20, bottom: 0 }}>
            <defs>
              <linearGradient id="colorRemaining" x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%" stopColor="#10b981" stopOpacity={0.3}/>
                <stop offset="95%" stopColor="#10b981" stopOpacity={0}/>
              </linearGradient>
            </defs>
            <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="currentColor" className="text-border/40" />
            <XAxis 
              dataKey="date" 
              axisLine={false}
              tickLine={false}
              tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }}
              dy={10}
            />
            <YAxis 
              axisLine={false}
              tickLine={false}
              tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }}
              allowDecimals={false}
            />
            <Tooltip 
              contentStyle={{ 
                backgroundColor: "hsl(var(--popover))", 
                border: "1px solid hsl(var(--border))",
                borderRadius: "8px",
                boxShadow: "0 4px 12px rgba(0,0,0,0.1)"
              }}
              itemStyle={{ color: "hsl(var(--foreground))" }}
            />
            <Area 
              type="monotone" 
              dataKey="remaining" 
              stroke="#10b981" 
              strokeWidth={3}
              fillOpacity={1} 
              fill="url(#colorRemaining)" 
              animationDuration={1500}
            />
          </AreaChart>
        </ResponsiveContainer>
      </div>
    </div>
  )
}
