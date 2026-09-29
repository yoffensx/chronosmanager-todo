"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import { useNavigate } from "react-router-dom"
import {
  Archive,
  BarChart3,
  Calendar,
  CalendarClock,
  LayoutList,
  Plus,
  Redo2,
  Search,
  Settings,
  Undo2,
  LayoutGrid,
  Flame,
} from "lucide-react"
import { motion, AnimatePresence } from "motion/react"
import { useShallow } from "zustand/react/shallow"
import { useStore } from "@/shared/lib/store"
import { useI18n, type TranslationKey } from "@/shared/lib/i18n"
import { formatDue } from "@/shared/lib/dates"
import { cn } from "@/shared/lib/utils"
import { Dialog, DialogContent, DialogTitle } from "@/shared/ui/dialog"
import { undoLatest, redoLatest } from "@/shared/lib/undo-actions"
import { TaskDialog } from "@/features/kanban/components/task-dialog"
import { priorityColor } from "@/features/kanban/components/priority-badge"

// ─── Quick-action definitions ────────────────────────────────────────────────

interface Action {
  id: string
  labelKey: TranslationKey
  label?: string
  keywords: string[]
  icon: React.ReactNode
  run: (ctx: { navigate: ReturnType<typeof useNavigate>; close: () => void }) => void
}

const STATIC_ACTIONS: Action[] = [
  {
    id: "nav-board",
    labelKey: "cmdBoards",
    keywords: ["доска", "board", "канбан", "kanban", "tablero", "tableau"],
    icon: <LayoutGrid className="h-4 w-4" />,
    run: ({ navigate, close }) => { close(); navigate("/board") },
  },
  {
    id: "nav-calendar",
    labelKey: "cmdCalendar",
    keywords: ["календарь", "calendar", "calendario", "kalender", "calendrier"],
    icon: <Calendar className="h-4 w-4" />,
    run: ({ navigate, close }) => { close(); navigate("/calendar") },
  },
  {
    id: "nav-stats",
    labelKey: "cmdStats",
    keywords: ["статистика", "stats", "analytics", "estadísticas", "statistik", "statistiques"],
    icon: <BarChart3 className="h-4 w-4" />,
    run: ({ navigate, close }) => { close(); navigate("/stats") },
  },
  {
    id: "nav-archive",
    labelKey: "cmdArchive",
    keywords: ["архив", "archive", "archivo", "archiv", "archives"],
    icon: <Archive className="h-4 w-4" />,
    run: ({ navigate, close }) => { close(); navigate("/archive") },
  },
  {
    id: "nav-views",
    labelKey: "cmdTodo",
    keywords: ["todo", "планнер", "planner", "представления", "views", "сегодня", "today", "просрочено", "overdue"],
    icon: <LayoutList className="h-4 w-4" />,
    run: ({ navigate, close }) => { close(); navigate("/views") },
  },
  {
    id: "nav-views-overdue",
    labelKey: "cmdOverdue",
    keywords: ["просроченные", "overdue", "deadline", "дедлайн", "vencidas", "überfällig", "retard"],
    icon: <Flame className="h-4 w-4 text-destructive" />,
    run: ({ navigate, close }) => { close(); navigate("/views") },
  },
  {
    id: "undo",
    labelKey: "hkUndo",
    keywords: ["отменить", "undo", "отмена", "deshacer", "rückgängig", "annuler", "cofnij"],
    icon: <Undo2 className="h-4 w-4" />,
    run: ({ close }) => { close(); undoLatest() },
  },
  {
    id: "redo",
    labelKey: "hkRedo",
    keywords: ["повторить", "redo", "вернуть", "rehacer", "wiederholen", "rétablir", "ponów"],
    icon: <Redo2 className="h-4 w-4" />,
    run: ({ close }) => { close(); redoLatest() },
  },
  {
    id: "nav-settings",
    labelKey: "cmdSettings",
    keywords: ["настройки", "settings", "тема", "theme", "ajustes", "einstellungen", "paramètres"],
    icon: <Settings className="h-4 w-4" />,
    run: ({ navigate, close }) => { close(); navigate("/settings") },
  },
]

// ─── Component ────────────────────────────────────────────────────────────────

export function CommandPalette({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const [openTaskId, setOpenTaskId] = useState<string | null>(null)

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="top-24 max-w-lg translate-y-0 gap-0 p-0">
          {/*
            Radix монтирует Content только при open, поэтому подписки на стор
            живут в PaletteBody и активны, пока палитра открыта. Раньше хуки
            стояли в этом компоненте и пересчитывали results на каждую мутацию
            задач даже при закрытой палитре.
          */}
          <PaletteBody
            close={() => onOpenChange(false)}
            onPickTask={(taskId) => setOpenTaskId(taskId)}
          />
        </DialogContent>
      </Dialog>

      <TaskDialog
        taskId={openTaskId}
        open={!!openTaskId}
        onOpenChange={(o) => !o && setOpenTaskId(null)}
      />
    </>
  )
}

function PaletteBody({
  close,
  onPickTask,
}: {
  close: () => void
  onPickTask: (taskId: string) => void
}) {
  const { activeTasks, boards, labels } = useStore(
    useShallow((s) => ({
      activeTasks: s.activeTasks,
      boards: s.boards,
      labels: s.labels,
    }))
  )
  const { t } = useI18n()
  const navigate = useNavigate()
  const [query, setQuery] = useState("")
  const [selected, setSelected] = useState(0)
  const listRef = useRef<HTMLDivElement>(null)

  // Build dynamic board-navigation actions.
  const boardActions = useMemo<Action[]>(
    () =>
      boards.map((b) => ({
        id: `board-${b.id}`,
        labelKey: "cmdOpenBoard" as TranslationKey,
        label: `${t("cmdOpenBoard")} ${b.name}`,
        keywords: [b.name.toLowerCase(), "доска", "board"],
        icon: (
          <span
            className="h-3 w-3 rounded-full"
            style={{ backgroundColor: b.color }}
          />
        ),
        run: ({ navigate, close }) => {
          close()
          navigate(`/board/${b.id}`)
        },
      })),
    [boards, t],
  )

  const allActions = useMemo(() => [...STATIC_ACTIONS, ...boardActions], [boardActions])

  const actionLabel = (a: Action) => a.label ?? t(a.labelKey)

  type ResultItem =
    | { kind: "task"; task: (typeof activeTasks)[number] }
    | { kind: "action"; action: Action }
    | { kind: "create"; query: string }

  const results = useMemo<ResultItem[]>(() => {
    const q = query.trim().toLowerCase()

    if (!q) {
      // No query: show top actions
      return allActions.slice(0, 6).map((a) => ({ kind: "action", action: a }))
    }

    const taskHits = activeTasks
      .filter((t) => {
        if (t.title.toLowerCase().includes(q)) return true
        if (t.description.toLowerCase().includes(q)) return true
        return t.labelIds.some((id) =>
          labels.find((l) => l.id === id)?.name.toLowerCase().includes(q),
        )
      })
      .slice(0, 8)
      .map<ResultItem>((t) => ({ kind: "task", task: t }))

    const actionHits = allActions
      .filter(
        (a) =>
          actionLabel(a).toLowerCase().includes(q) ||
          a.keywords.some((k) => k.includes(q)),
      )
      .slice(0, 4)
      .map<ResultItem>((a) => ({ kind: "action", action: a }))

    const combined: ResultItem[] = [...taskHits, ...actionHits]
    if (combined.length === 0) combined.push({ kind: "create", query })
    return combined
  }, [query, activeTasks, labels, allActions])

  useEffect(() => {
    setSelected(0)
  }, [results.length])

  const boardName = (id: string) => boards.find((b) => b.id === id)?.name ?? ""

  const pickTask = (taskId: string, boardId: string) => {
    close()
    navigate(`/board/${boardId}`)
    setTimeout(() => onPickTask(taskId), 50)
  }

  const activate = (item: ResultItem) => {
    if (item.kind === "task") pickTask(item.task.id, item.task.boardId)
    else if (item.kind === "action") item.action.run({ navigate, close })
    else {
      // "Create task" shortcut: opens quick-add with prefilled title
      close()
      // Dispatch a custom event that QuickAddDialog listens to.
      window.dispatchEvent(
        new CustomEvent("chronos:quick-add", { detail: { title: item.query } }),
      )
    }
  }

  const itemVariants = {
    hidden: { opacity: 0, y: 4 },
    show:   { opacity: 1, y: 0, transition: { type: "spring" as const, stiffness: 420, damping: 32 } },
  }

  return (
    <>
      <DialogTitle className="sr-only">{t("commandPalette")}</DialogTitle>

      {/* Search bar */}
      <div className="flex items-center gap-2.5 border-b border-border px-4">
        <Search className="h-4 w-4 shrink-0 text-muted-foreground" />
        <input
          autoFocus
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || e.keyCode === 229) return
            if (e.key === "ArrowDown") {
              e.preventDefault()
              setSelected((s) => Math.min(s + 1, results.length - 1))
            } else if (e.key === "ArrowUp") {
              e.preventDefault()
              setSelected((s) => Math.max(s - 1, 0))
            } else if (e.key === "Enter" && results[selected]) {
              activate(results[selected])
            }
          }}
          placeholder={t("searchPlaceholder")}
          className="h-12 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
          aria-label={t("commandPalette")}
        />
        <kbd className="rounded border border-border bg-accent px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
          Esc
        </kbd>
      </div>

      {/* Results */}
      <div ref={listRef} className="max-h-[22rem] overflow-y-auto p-1.5">
        {!query && (
          <p className="px-3 pb-1 pt-2 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
            {t("quickActions")}
          </p>
        )}

        <AnimatePresence mode="popLayout">
          {results.map((item, i) => {
            const isActive = i === selected
            const key =
              item.kind === "task"
                ? item.task.id
                : item.kind === "action"
                  ? item.action.id
                  : "create"

            return (
              <motion.button
                key={key}
                variants={itemVariants}
                initial="hidden"
                animate="show"
                exit={{ opacity: 0, scale: 0.97 }}
                onClick={() => activate(item)}
                onMouseEnter={() => setSelected(i)}
                className={cn(
                  "flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm transition-colors",
                  isActive ? "bg-accent" : "hover:bg-accent/60",
                )}
              >
                {item.kind === "task" && (
                  <>
                    <span
                      className="h-2 w-2 shrink-0 rounded-full"
                      style={{ backgroundColor: priorityColor(item.task.priority) }}
                    />
                    <span
                      className={cn(
                        "flex-1 truncate",
                        item.task.completedAt && "line-through opacity-60",
                      )}
                    >
                      {item.task.title}
                    </span>
                    {item.task.dueDate && (
                      <span className="inline-flex shrink-0 items-center gap-1 font-mono text-[11px] text-muted-foreground">
                        <CalendarClock className="h-3 w-3" />
                        {formatDue(item.task.dueDate, item.task.hasDueTime, item.task.dueEnd)}
                      </span>
                    )}
                    <span className="shrink-0 rounded-full bg-accent px-2 py-0.5 text-[10px] text-muted-foreground">
                      {boardName(item.task.boardId)}
                    </span>
                  </>
                )}

                {item.kind === "action" && (
                  <>
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-border bg-accent text-muted-foreground">
                      {item.action.icon}
                    </span>
                    <span className="flex-1 truncate">{actionLabel(item.action)}</span>
                    <kbd className="rounded border border-border bg-card px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                      Enter
                    </kbd>
                  </>
                )}

                {item.kind === "create" && (
                  <>
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-primary/40 bg-primary/10 text-primary">
                      <Plus className="h-4 w-4" />
                    </span>
                    <span className="flex-1 truncate">
                      {t("createTask")}{" "}
                      <span className="font-medium text-foreground">
                        &ldquo;{item.query}&rdquo;
                      </span>
                    </span>
                  </>
                )}
              </motion.button>
            )
          })}
        </AnimatePresence>
      </div>

      {/* Footer hint */}
      <div className="flex items-center gap-3 border-t border-border px-4 py-2 text-[11px] text-muted-foreground">
        <span><kbd className="font-mono">↑↓</kbd> {t("navHint")}</span>
        <span><kbd className="font-mono">Enter</kbd> {t("selectHint")}</span>
        <span><kbd className="font-mono">Esc</kbd> {t("closeHint")}</span>
      </div>
    </>
  )
}
