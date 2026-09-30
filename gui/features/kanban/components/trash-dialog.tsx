import { useEffect, useMemo, useState } from "react"
import { format } from "date-fns"
import { Check, CheckSquare, Trash2, Undo2, X } from "lucide-react"
import { useStore } from "@/shared/lib/store"
import { useI18n } from "@/shared/lib/i18n"
import { useSettings } from "@/shared/lib/theme"
import { staleDeletedTaskIds, trashDaysLeft } from "@/shared/lib/trash"
import { withUndoBatch } from "@/shared/lib/undo-actions"
import { useUndo } from "@/shared/lib/undo"
import { cn } from "@/shared/lib/utils"
import { Button } from "@/shared/ui/button"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/shared/ui/dialog"

/**
 * Корзина: удалённые задачи (deletedAt) со всех досок. Компактные строки
 * с мультивыделением (клик / Shift+клик — как на доске): выделенное можно
 * восстановить или стереть разом. Восстановление возвращает задачу в её
 * последнюю колонку; безвозвратное удаление чистит запись из хранилища.
 * Автоочистка просроченных — при открытии диалога и фоном в App.
 */
export function TrashDialog({
  open,
  onOpenChange,
  boardId,
}: {
  open: boolean
  onOpenChange: (o: boolean) => void
  boardId: string
}) {
  const { t } = useI18n()
  const { trashRetentionDays } = useSettings()
  // Селекторы — только стабильные ссылки стора; производный фильтр через
  // useMemo (свежий массив из селектора ломает useSyncExternalStore циклом).
  const tasks = useStore((s) => s.tasks)
  const boards = useStore((s) => s.boards)
  const restoreTask = useStore((s) => s.restoreTask)
  const purgeTask = useStore((s) => s.purgeTask)
  // Корзина скоупится на текущую доску.
  const deleted = useMemo(() => tasks.filter((t) => t.deletedAt && t.boardId === boardId), [tasks, boardId])
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [confirmEmpty, setConfirmEmpty] = useState(false)
  const { pushUndo } = useUndo()

  // Просроченные задачи чистим сразу при открытии корзины — вся автоочистка
  // одной записью undo (можно вернуть всё разом через Ctrl+Z).
  useEffect(() => {
    if (!open) return
    setSelected(new Set())
    setConfirmEmpty(false)
    withUndoBatch("actDeleteTask", () => {
      for (const id of staleDeletedTaskIds(useStore.getState().tasks, trashRetentionDays)) {
        purgeTask(id)
      }
    })
  }, [open, trashRetentionDays, purgeTask])

  const sorted = useMemo(
    () => [...deleted].sort((a, b) => (b.deletedAt ?? "").localeCompare(a.deletedAt ?? "")),
    [deleted],
  )

  const boardName = (boardId: string) => boards.find((b) => b.id === boardId)?.name ?? "—"

  const toggleSelect = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const restoreSelected = () => {
    withUndoBatch("actRestoreTask", () => {
      for (const id of selected) restoreTask(id)
    })
    pushUndo({ label: `${t("restore")} (${selected.size})` })
    setSelected(new Set())
  }

  const purgeSelected = () => {
    withUndoBatch("actDeleteTask", () => {
      for (const id of selected) purgeTask(id)
    })
    pushUndo({ label: `${t("deleteForever")} (${selected.size})` })
    setSelected(new Set())
  }

  const restoreAll = () => {
    withUndoBatch("actRestoreTask", () => {
      for (const task of deleted) restoreTask(task.id)
    })
    pushUndo({ label: t("restoreAll") })
    setSelected(new Set())
  }

  const handleEmpty = () => {
    if (!confirmEmpty) {
      setConfirmEmpty(true)
      return
    }
    withUndoBatch("actDeleteTask", () => {
      for (const task of deleted) purgeTask(task.id)
    })
    pushUndo({ label: t("emptyTrash") })
    setConfirmEmpty(false)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Trash2 className="h-4 w-4 text-muted-foreground" />
            {t("trash")}
            {sorted.length > 0 && (
              <span className="rounded-full bg-accent px-2 py-0.5 font-mono text-[11px] text-muted-foreground">
                {sorted.length}
              </span>
            )}
          </DialogTitle>
        </DialogHeader>

        <p className="-mt-1 text-xs text-muted-foreground">
          {t("trashAutoPurge").replace("{days}", String(trashRetentionDays))}
        </p>

        {sorted.length === 0 ? (
          <div className="flex flex-col items-center gap-2 py-6 text-muted-foreground">
            <Trash2 className="h-8 w-8 opacity-40" />
            <p className="text-sm">{t("trashEmpty")}</p>
          </div>
        ) : (
          <>
            <div className="flex flex-col gap-1">
              {sorted.map((task) => {
                const isSel = selected.has(task.id)
                const left = trashDaysLeft(task.deletedAt!, trashRetentionDays)
                return (
                  <div
                    key={task.id}
                    onClick={() => toggleSelect(task.id)}
                    className={cn(
                      "card-elevated flex cursor-pointer select-none items-center gap-1.5 rounded-lg border border-border px-2 py-1",
                      isSel &&
                        "border-primary/60! bg-primary/[0.06]! shadow-[0_0_0_2px_var(--primary)]!",
                    )}
                    title={t("trashSelectHint")}
                  >
                    <span
                      aria-hidden
                      className={cn(
                        "flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded border transition-colors",
                        isSel
                          ? "border-primary bg-primary text-primary-foreground"
                          : "border-muted-foreground/40",
                      )}
                    >
                      {isSel && <Check className="h-2.5 w-2.5" strokeWidth={3} />}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p
                        className={cn(
                          "truncate text-[13px] leading-snug",
                          task.completedAt && "line-through opacity-60",
                        )}
                      >
                        {task.title}
                      </p>
                      <p className="truncate font-mono text-[10px] leading-tight text-muted-foreground">
                        {boardName(task.boardId)} · {format(new Date(task.deletedAt!), "dd.MM")} ·{" "}
                        {t("daysLeftShort").replace("{n}", String(left))}
                      </p>
                    </div>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      className="shrink-0 text-muted-foreground hover:text-foreground"
                      onClick={(e) => {
                        e.stopPropagation()
                        restoreTask(task.id)
                      }}
                      aria-label={t("restore")}
                      title={t("restore")}
                    >
                      <Undo2 className="h-3.5 w-3.5" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      className="shrink-0 text-muted-foreground hover:text-destructive"
                      onClick={(e) => {
                        e.stopPropagation()
                        purgeTask(task.id)
                      }}
                      aria-label={t("deleteForever")}
                      title={t("deleteForever")}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                )
              })}
            </div>

            {/* Футер: массовые действия над выделением, иначе — вся корзина */}
            <div className="mt-1 flex flex-wrap items-center justify-end gap-2">
              {selected.size > 0 ? (
                <>
                  <span
                    aria-label={t("selectedTasks")}
                    className="flex items-center gap-1 rounded-lg bg-primary/10 px-2 py-1 font-mono text-xs font-bold text-primary"
                  >
                    <CheckSquare className="h-3.5 w-3.5" />
                    {selected.size}
                  </span>
                  <Button size="sm" onClick={restoreSelected}>
                    <Undo2 className="mr-1.5 h-3.5 w-3.5" />
                    {t("restore")} ({selected.size})
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                    onClick={purgeSelected}
                  >
                    <Trash2 className="mr-1.5 h-3.5 w-3.5" />
                    {t("deleteForever")} ({selected.size})
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    className="text-muted-foreground hover:text-foreground"
                    onClick={() => setSelected(new Set())}
                    aria-label={t("clearSelection")}
                    title={t("clearSelection")}
                  >
                    <X className="h-3.5 w-3.5" />
                  </Button>
                </>
              ) : (
                <>
                  <Button size="sm" variant="outline" onClick={restoreAll}>
                    <Undo2 className="mr-1.5 h-3.5 w-3.5" />
                    {t("restoreAll")}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    className={cn(
                      confirmEmpty && "border-destructive/60 text-destructive hover:bg-destructive/10",
                    )}
                    onClick={handleEmpty}
                    onBlur={() => setConfirmEmpty(false)}
                  >
                    <Trash2 className="mr-1.5 h-3.5 w-3.5" />
                    {confirmEmpty ? t("emptyTrashConfirm") : t("emptyTrash")}
                  </Button>
                </>
              )}
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
