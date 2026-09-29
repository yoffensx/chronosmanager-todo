// Тяжёлая часть burndown-виджета: recharts (~300KB chunk) и вычисление
// данных. Загружается лениво (React.lazy в board-burndown.tsx) и монтируется
// только пока график раскрыт — в свёрнутом состоянии ни подписок, ни SVG.
import { useMemo } from "react"
import { useStore } from "@/shared/lib/store"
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

export function BurndownChart({ colIds }: { colIds: Set<string> }) {
  const tasks = useStore((s) => s.tasks)

  const data = useMemo(() => {
    const boardTasks = tasks.filter((t) => colIds.has(t.columnId))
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
  }, [tasks, colIds])

  if (data.length === 0) return null

  return (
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
          tick={{ fontSize: 11, fill: "var(--muted-foreground)" }}
          dy={10}
        />
        <YAxis
          axisLine={false}
          tickLine={false}
          tick={{ fontSize: 11, fill: "var(--muted-foreground)" }}
          allowDecimals={false}
        />
        <Tooltip
          contentStyle={{
            backgroundColor: "var(--popover)",
            border: "1px solid var(--border)",
            borderRadius: "8px",
            boxShadow: "0 4px 12px rgba(0,0,0,0.1)"
          }}
          itemStyle={{ color: "var(--foreground)" }}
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
  )
}
