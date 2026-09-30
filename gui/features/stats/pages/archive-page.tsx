"use client"

import { useMemo, useRef } from "react"
import { useVirtualizer } from "@tanstack/react-virtual"
import { useShallow } from "zustand/react/shallow"
import { useParams } from "react-router-dom"
import { format } from "date-fns"
import { Archive, ArchiveRestore } from "lucide-react"
import { useStore } from "@/shared/lib/store"
import { type Task } from "@/shared/lib/types"
import { cn } from "@/shared/lib/utils"
import { useI18n } from "@/shared/lib/i18n"
import { Button } from "@/shared/ui/button"
import { priorityColor } from "@/features/kanban/components/priority-badge"

export function ArchivePage() {
  const { boardId } = useParams<{ boardId?: string }>()
  const { tasks, boards, restoreTask } = useStore(
    useShallow((s) => ({
      tasks: s.tasks,
      boards: s.boards,
      restoreTask: s.restoreTask,
    }))
  )
  const { t } = useI18n()
  const sortedBoards = useMemo(() => [...boards].sort((a, b) => a.position - b.position), [boards])
  const activeBoard = useMemo(
    () => (boardId ? boards.find((b) => b.id === boardId) : sortedBoards[0]) ?? sortedBoards[0],
    [boardId, boards, sortedBoards],
  )
  const currentBoardId = activeBoard?.id

  const archived = useMemo(
    () =>
      currentBoardId
        ? tasks
            .filter((t) => t.archivedAt && !t.deletedAt && t.boardId === currentBoardId)
            .sort((a, b) => (b.archivedAt ?? "").localeCompare(a.archivedAt ?? ""))
        : [],
    [tasks, currentBoardId],
  )

  const boardName = (id: string) => boards.find((b) => b.id === id)?.name ?? "—"

  const parentRef = useRef<HTMLDivElement>(null)

  const rowVirtualizer = useVirtualizer({
    count: archived.length,
    getScrollElement: () => parentRef.current,
    estimateSize: () => 72,
  })

  return (
    <div className="ambient-glow flex flex-1 flex-col overflow-hidden">
      <header data-tauri-drag-region className="pt-safe flex min-h-header shrink-0 items-center gap-4 border-b border-border/60 px-6">
        <h1 className="text-lg font-bold tracking-tight">{t("archive")}</h1>
        {activeBoard && (
          <span className="flex items-center gap-1.5 rounded-md border border-border bg-surface px-2.5 py-1 text-xs font-medium text-foreground">
            <span
              className="h-2 w-2 shrink-0 rounded-full"
              style={{ backgroundColor: activeBoard.color }}
            />
            {activeBoard.name}
          </span>
        )}
        <span className="flex items-center gap-1.5 rounded-md border border-border bg-surface px-3 py-1 text-sm font-medium text-muted-foreground">
          <Archive className="h-3.5 w-3.5" />
          {archived.length}
        </span>
      </header>

      <div ref={parentRef} className="flex-1 overflow-y-auto p-6">
        {archived.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-3 text-muted-foreground">
            <Archive className="h-10 w-10 opacity-40" />
            <p className="text-sm">{t("archiveEmpty")}</p>
          </div>
        ) : (
          <div
            className="mx-auto max-w-2xl"
            style={{
              height: `${rowVirtualizer.getTotalSize()}px`,
              width: "100%",
              position: "relative",
            }}
          >
            {rowVirtualizer.getVirtualItems().map((virtualRow) => {
              const task = archived[virtualRow.index]
              return (
                <div
                  key={virtualRow.key}
                  style={{
                    position: "absolute",
                    top: 0,
                    left: 0,
                    width: "100%",
                    height: `${virtualRow.size}px`,
                    transform: `translateY(${virtualRow.start}px)`,
                  }}
                  className="pb-2"
                >
                  <ArchiveRow
                    task={task}
                    boardName={boardName(task.boardId)}
                    stamp={task.archivedAt}
                    onRestore={() => restoreTask(task.id)}
                  />
                </div>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}

function ArchiveRow({
  task,
  boardName,
  stamp,
  onRestore,
}: {
  task: Task
  boardName: string
  stamp: string | null
  onRestore: () => void
}) {
  const { t, priorityLabel, dateLocale } = useI18n()
  return (
    <div className="flex items-center h-full gap-3 rounded-xl border border-border bg-card p-3">
      <span
        className="h-2.5 w-2.5 shrink-0 rounded-full"
        style={{ backgroundColor: priorityColor(task.priority) }}
        title={priorityLabel(task.priority)}
      />
      <div className="flex min-w-0 flex-1 flex-col">
        <span
          className={cn(
            "truncate text-sm font-medium",
            task.completedAt && "line-through opacity-60",
          )}
        >
          {task.title}
        </span>
        <span className="text-xs text-muted-foreground">
          {boardName}
          {stamp && (
            <>
              {" · "}
              {t("archivedSince")} {format(new Date(stamp), "dd.MM.yyyy HH:mm", { locale: dateLocale })}
            </>
          )}
        </span>
      </div>
      <Button variant="outline" size="sm" onClick={onRestore}>
        <ArchiveRestore className="h-3.5 w-3.5" />
        {t("restore")}
      </Button>
    </div>
  )
}
