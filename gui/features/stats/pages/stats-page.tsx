"use client"

import { useMemo } from "react"
import { format, isPast, isToday, subDays } from "date-fns"
import {
  AlertTriangle,
  CheckCircle2,
  ListTodo,
  TrendingUp,
  Timer,
} from "lucide-react"
import {
  Bar,
  ComposedChart,
  Line,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts"
import { useShallow } from "zustand/react/shallow"
import { useStore } from "@/shared/lib/store"
import { type Priority } from "@/shared/lib/types"
import { useI18n } from "@/shared/lib/i18n"
import { priorityColor } from "@/features/kanban/components/priority-badge"

export function StatsPage() {
  const { activeTasks, boards } = useStore(
    useShallow((s) => ({
      activeTasks: s.activeTasks,
      boards: s.boards,
    }))
  )
  const { t, priorityLabel, dateLocale } = useI18n()

  const stats = useMemo(() => {
    const total = activeTasks.length
    const completed = activeTasks.filter((t) => t.completedAt).length
    
    let totalLeadTimeDays = 0
    let leadTimeCount = 0
    for (const t of activeTasks) {
      if (t.completedAt) {
        const start = new Date(t.createdAt).getTime()
        const end = new Date(t.completedAt).getTime()
        totalLeadTimeDays += (end - start) / (1000 * 60 * 60 * 24)
        leadTimeCount++
      }
    }
    const avgLeadTime = leadTimeCount > 0 ? (totalLeadTimeDays / leadTimeCount).toFixed(1) : "0.0"

    const open = total - completed
    const overdue = activeTasks.filter((t) => {
      if (!t.dueDate || t.completedAt) return false
      const d = new Date(t.dueDate)
      return isPast(d) && !isToday(d)
    }).length
    const rate = total > 0 ? Math.round((completed / total) * 100) : 0
    return { total, completed, open, overdue, rate, avgLeadTime }
  }, [activeTasks])

  // Completed per day, last 14 days.
  const perDay = useMemo(() => {
    const days: { key: string; label: string; done: number; totalLeadTime: number; avgLeadTime: number }[] = []
    for (let i = 13; i >= 0; i--) {
      const d = subDays(new Date(), i)
      days.push({ key: format(d, "yyyy-MM-dd"), label: format(d, "dd.MM"), done: 0, totalLeadTime: 0, avgLeadTime: 0 })
    }
    const index = new Map(days.map((d, i) => [d.key, i]))
    for (const t of activeTasks) {
      if (!t.completedAt) continue
      const key = format(new Date(t.completedAt), "yyyy-MM-dd")
      const i = index.get(key)
      if (i !== undefined) {
        days[i].done++
        const leadTimeDays = Math.max(0, (new Date(t.completedAt).getTime() - new Date(t.createdAt).getTime()) / (1000 * 60 * 60 * 24))
        days[i].totalLeadTime += leadTimeDays
      }
    }
    for (const day of days) {
      day.avgLeadTime = day.done > 0 ? parseFloat((day.totalLeadTime / day.done).toFixed(1)) : 0
    }
    return days
  }, [activeTasks])

  // Priority distribution among open tasks.
  const byPriority = useMemo(() => {
    const counts = new Map<Priority, number>()
    for (const t of activeTasks) {
      if (t.completedAt) continue
      counts.set(t.priority, (counts.get(t.priority) ?? 0) + 1)
    }
    return (["high", "medium", "low"] as Priority[])
      .map((p) => ({
        name: priorityLabel(p),
        value: counts.get(p) ?? 0,
        color: priorityColor(p),
      }))
      .filter((d) => d.value > 0)
  }, [activeTasks, priorityLabel])

  // Per-board progress.
  const byBoard = useMemo(
    () =>
      [...boards]
        .sort((a, b) => a.position - b.position)
        .map((b) => {
          const tasks = activeTasks.filter((t) => t.boardId === b.id)
          const done = tasks.filter((t) => t.completedAt).length
          return {
            id: b.id,
            name: b.name,
            color: b.color,
            total: tasks.length,
            done,
            pct: tasks.length > 0 ? Math.round((done / tasks.length) * 100) : 0,
          }
        }),
    [boards, activeTasks],
  )

  const kpis = [
    { label: t("totalTasks"), value: stats.total, icon: ListTodo, tone: "text-foreground" },
    { label: t("completed"), value: stats.completed, icon: CheckCircle2, tone: "text-primary" },
    { label: t("overdue"), value: stats.overdue, icon: AlertTriangle, tone: "text-destructive" },
    { label: t("progress"), value: `${stats.rate}%`, icon: TrendingUp, tone: "text-primary" },
    { label: t("avgLeadTime"), value: `${stats.avgLeadTime}d`, icon: Timer, tone: "text-amber-500" },
  ]

  return (
    <div className="ambient-glow flex flex-1 flex-col overflow-y-auto">
      <header data-tauri-drag-region className="pt-safe flex min-h-header shrink-0 items-center border-b border-border/60 px-4 md:px-6">
        <h1 className="text-lg font-bold tracking-tight">{t("stats")}</h1>
      </header>

      <div className="flex flex-col gap-4 p-4 md:gap-6 md:p-6">
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
          {kpis.map((kpi) => (
            <div
              key={kpi.label}
              className="flex flex-col gap-2 rounded-xl border border-border bg-card p-4"
            >
              <div className="flex items-center gap-2 text-muted-foreground">
                <kpi.icon className="h-4 w-4" />
                <span className="text-xs font-medium uppercase tracking-wide">
                  {kpi.label}
                </span>
              </div>
              <span className={`font-mono text-3xl font-bold ${kpi.tone}`}>
                {kpi.value}
              </span>
            </div>
          ))}
        </div>

        <div className="grid gap-6 lg:grid-cols-5">
          <section className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4 lg:col-span-3">
            <h2 className="text-sm font-semibold">
              {t("completedAndLeadTime")}
            </h2>
            <div className="h-56">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={perDay} margin={{ top: 4, right: 4, bottom: 0, left: -28 }}>
                  <XAxis
                    dataKey="label"
                    tick={{ fontSize: 10, fill: "var(--muted-foreground)" }}
                    tickLine={false}
                    axisLine={false}
                    interval={1}
                  />
                  <YAxis
                    yAxisId="left"
                    allowDecimals={false}
                    tick={{ fontSize: 10, fill: "var(--muted-foreground)" }}
                    tickLine={false}
                    axisLine={false}
                  />
                  <YAxis
                    yAxisId="right"
                    orientation="right"
                    tick={{ fontSize: 10, fill: "var(--muted-foreground)" }}
                    tickLine={false}
                    axisLine={false}
                  />
                  <Tooltip
                    cursor={{ fill: "var(--accent)" }}
                    contentStyle={{
                      backgroundColor: "var(--card)",
                      border: "1px solid var(--border)",
                      borderRadius: 8,
                      fontSize: 12,
                      color: "var(--foreground)",
                    }}
                    labelFormatter={(l) => `${t("dateLabel")}: ${l}`}
                  />
                  <Bar yAxisId="left" dataKey="done" name={t("completed")} fill="var(--primary)" radius={[4, 4, 0, 0]} />
                  <Line yAxisId="right" type="monotone" dataKey="avgLeadTime" name={t("leadTime")} stroke="#f5a623" strokeWidth={2} dot={{ r: 3 }} />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          </section>

          <section className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4 lg:col-span-2">
            <h2 className="text-sm font-semibold">{t("openByPriority")}</h2>
            {byPriority.length === 0 ? (
              <div className="flex h-56 items-center justify-center text-sm text-muted-foreground">
                {t("noOpenTasks")}
              </div>
            ) : (
              <div className="flex h-56 items-center gap-4">
                {/* Square wrapper so the pie renders in an equal width/height box —
                    otherwise the circle comes out slightly oval and segments look crooked. */}
                <div className="aspect-square h-full shrink-0">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie
                        data={byPriority}
                        dataKey="value"
                        nameKey="name"
                        cx="50%"
                        cy="50%"
                        innerRadius="55%"
                        outerRadius="85%"
                        paddingAngle={3}
                        strokeWidth={0}
                      >
                        {byPriority.map((d) => (
                          <Cell key={d.name} fill={d.color} />
                        ))}
                      </Pie>
                    <Tooltip
                      contentStyle={{
                        backgroundColor: "var(--card)",
                        border: "1px solid var(--border)",
                        borderRadius: 8,
                        fontSize: 12,
                        color: "var(--foreground)",
                      }}
                    />
                    </PieChart>
                  </ResponsiveContainer>
                </div>
                <ul className="flex flex-col gap-2">
                  {byPriority.map((d) => (
                    <li key={d.name} className="flex items-center gap-2 text-xs">
                      <span
                        className="h-2.5 w-2.5 rounded-full"
                        style={{ backgroundColor: d.color }}
                      />
                      <span className="text-muted-foreground">{d.name}</span>
                      <span className="font-mono font-medium">{d.value}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </section>
        </div>

        <section className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4">
          <h2 className="text-sm font-semibold">{t("progressByBoard")}</h2>
          {byBoard.length === 0 ? (
            <p className="py-4 text-center text-sm text-muted-foreground">{t("noBoards")}</p>
          ) : (
            <ul className="flex flex-col gap-3">
              {byBoard.map((b) => (
                <li key={b.id} className="flex flex-col gap-1.5">
                  <div className="flex items-center gap-2 text-sm">
                    <span
                      className="h-2.5 w-2.5 rounded-full"
                      style={{ backgroundColor: b.color }}
                    />
                    <span className="flex-1 font-medium">{b.name}</span>
                    <span className="font-mono text-xs text-muted-foreground">
                      {b.done}/{b.total} · {b.pct}%
                    </span>
                  </div>
                  <div
                    className="h-2 overflow-hidden rounded-full bg-accent"
                    role="progressbar"
                    aria-valuenow={b.pct}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-label={`${t("boardProgress")} ${b.name}`}
                  >
                    <div
                      className="h-full rounded-full transition-all"
                      style={{ width: `${b.pct}%`, backgroundColor: b.color }}
                    />
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>

        <p className="text-center text-xs text-muted-foreground" suppressHydrationWarning>
          {t("dataAsOf")} {format(new Date(), "dd.MM.yyyy HH:mm", { locale: dateLocale })}
        </p>
      </div>
    </div>
  )
}
