import { useEffect, useRef, useState, useMemo } from "react"
import { useShallow } from "zustand/react/shallow"
import { NavLink, useLocation, useNavigate, useParams } from "react-router-dom"
import {
  DndContext,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core"
import {
  SortableContext,
  arrayMove,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable"
import { CSS } from "@dnd-kit/utilities"
import { BarChart3, Calendar, GripVertical, LayoutList, Plus, Settings, Trash2 } from "lucide-react"
import { useStore } from "@/shared/lib/store"
import { guard } from "@/shared/lib/errors"
import { useI18n, type TranslationKey } from "@/shared/lib/i18n"
import { cn } from "@/shared/lib/utils"
import type { Board } from "@/shared/lib/types"
import { Input } from "@/shared/ui/input"

const NAV_ITEMS: { to: string; labelKey: TranslationKey | null; literal?: string; icon: typeof LayoutList }[] = [
  { to: "/views", labelKey: null, literal: "Todo", icon: LayoutList },
  { to: "/calendar", labelKey: "calendar", icon: Calendar },
  { to: "/stats", labelKey: "stats", icon: BarChart3 },
  { to: "/settings", labelKey: "settings", icon: Settings },
]

/**
 * Mobile navigation as a draggable bottom sheet.
 * - Open via the top-bar menu button (controlled `open`) or by swiping up the bottom grabber.
 * - Drag the sheet down (or tap the backdrop) to dismiss.
 */
export function MobileNav({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const { boards, createBoard, deleteBoard, reorderBoards } = useStore(
    useShallow((s) => ({
      boards: s.boards,
      createBoard: s.createBoard,
      deleteBoard: s.deleteBoard,
      reorderBoards: s.reorderBoards,
    }))
  )

  const boardTaskCounts = useStore(
    useShallow((s) => {
      const colToBoard = new Map<string, string>()
      for (const c of s.columns) colToBoard.set(c.id, c.boardId)
      
      const counts: Record<string, number> = {}
      for (const t of s.activeTasks) {
        if (t.completedAt) continue
        const bid = colToBoard.get(t.columnId)
        if (bid) {
          counts[bid] = (counts[bid] ?? 0) + 1
        }
      }
      return counts
    })
  )
  const { t } = useI18n()
  const navigate = useNavigate()
  const location = useLocation()
  const { boardId } = useParams()

  const [adding, setAdding] = useState(false)
  const [newName, setNewName] = useState("")

  // Drag state for the sheet (drag DOWN to dismiss while open).
  const [dragY, setDragY] = useState(0)
  const dragStart = useRef<number | null>(null)

  // Drag state for the grabber (drag UP to reveal while closed).
  const [openDragY, setOpenDragY] = useState(0)
  const openStart = useRef<number | null>(null)
  const [openDragging, setOpenDragging] = useState(false)

  // Reset drag offsets whenever the sheet opens/closes.
  useEffect(() => {
    setDragY(0)
    setOpenDragY(0)
  }, [open])

  const sortedBoards = [...boards].sort((a, b) => a.position - b.position)

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
  )

  const handleBoardDragEnd = (event: DragEndEvent) => {
    const { active, over } = event
    if (!over || active.id === over.id) return
    const oldIndex = sortedBoards.findIndex((b) => b.id === active.id)
    const newIndex = sortedBoards.findIndex((b) => b.id === over.id)
    if (oldIndex === -1 || newIndex === -1) return
    const reordered = arrayMove(sortedBoards, oldIndex, newIndex)
    reorderBoards(reordered.map((b, i) => ({ ...b, position: i })))
  }

  const taskCount = (bid: string) => boardTaskCounts[bid] ?? 0

  const go = (to: string) => {
    navigate(to)
    onOpenChange(false)
  }

  const handleCreate = () => {
    const name = newName.trim()
    if (!name) {
      setAdding(false)
      return
    }
    guard(async () => {
      const id = await createBoard(name)
      setNewName("")
      setAdding(false)
      navigate(`/board/${id}`)
      onOpenChange(false)
    })
  }

  // Sheet drag handlers (drag down to dismiss).
  const onDragStart = (clientY: number) => {
    dragStart.current = clientY
  }
  const onDragMove = (clientY: number) => {
    if (dragStart.current === null) return
    const delta = clientY - dragStart.current
    if (delta > 0) setDragY(delta)
  }
  const onDragEnd = () => {
    if (dragStart.current === null) return
    dragStart.current = null
    if (dragY > 110) onOpenChange(false)
    else setDragY(0)
  }

  // Grabber drag handlers (drag UP to open — pull the sheet into view).
  const onOpenDragStart = (clientY: number) => {
    openStart.current = clientY
    setOpenDragging(true)
  }
  const onOpenDragMove = (clientY: number) => {
    if (openStart.current === null) return
    const delta = openStart.current - clientY
    setOpenDragY(Math.max(0, delta))
  }
  const onOpenDragEnd = () => {
    if (openStart.current === null) return
    openStart.current = null
    setOpenDragging(false)
    if (openDragY > 80) onOpenChange(true)
    else setOpenDragY(0)
  }

  return (
    <div data-mobile-nav className="md:hidden">
      {/* Bottom grabber — pull up to reveal the sheet */}
      <div
        className={cn(
          "pointer-events-none fixed inset-x-0 bottom-0 z-30 flex justify-center pb-[calc(env(safe-area-inset-bottom)+5px)] pt-7 transition-opacity",
          open ? "opacity-0" : "opacity-100",
        )}
      >
        <div
          aria-label={t("openMenu")}
          role="button"
          className="pointer-events-auto flex w-full cursor-grab touch-none items-center justify-center px-4 py-5 active:cursor-grabbing"
          onPointerDown={(e) => {
            ;(e.target as HTMLElement).setPointerCapture(e.pointerId)
            onOpenDragStart(e.clientY)
          }}
          onPointerMove={(e) => onOpenDragMove(e.clientY)}
          onPointerUp={onOpenDragEnd}
          onPointerCancel={onOpenDragEnd}
        >
          <span className="h-1.5 w-10 rounded-full bg-muted-foreground/50" />
        </div>
      </div>

      {/* Backdrop */}
      <div
        className={cn(
          "fixed inset-0 z-40 bg-black/50 backdrop-blur-sm transition-opacity duration-200",
          open ? "opacity-100" : "pointer-events-none opacity-0",
        )}
        onClick={() => onOpenChange(false)}
      />

      {/* Bottom sheet */}
      <div
        className={cn(
          "fixed inset-x-0 bottom-0 z-50 flex max-h-[85vh] flex-col rounded-t-2xl border-t border-sidebar-border bg-sidebar backdrop-blur-xl text-sidebar-foreground shadow-2xl",
          dragStart.current === null && !openDragging && "transition-transform duration-300 ease-out",
        )}
        style={{
          transform: open
            ? `translateY(${dragY}px)`
            : `translateY(calc(100% - ${openDragY}px))`,
        }}
      >
        {/* Drag handle */}
        <div
          className="flex shrink-0 cursor-grab touch-none items-center justify-center px-4 pb-2 pt-3 active:cursor-grabbing"
          onPointerDown={(e) => {
            ;(e.target as HTMLElement).setPointerCapture(e.pointerId)
            onDragStart(e.clientY)
          }}
          onPointerMove={(e) => onDragMove(e.clientY)}
          onPointerUp={onDragEnd}
          onPointerCancel={onDragEnd}
        >
          <span className="h-1.5 w-10 rounded-full bg-muted-foreground/40" />
        </div>

        <div className="flex flex-col gap-4 overflow-y-auto px-4 pb-[calc(env(safe-area-inset-bottom)+1rem+6px)] pt-1">
          {/* Primary destinations as 2x2 tiles */}
          <div className="grid grid-cols-2 gap-2">
            {NAV_ITEMS.map(({ to, labelKey, literal, icon: Icon }, i) => {
              const active = location.pathname === to
              return (
                <button
                  key={to}
                  onClick={() => go(to)}
                  style={{ animationDelay: `${i * 40}ms` }}
                  className={cn(
                    "animate-in-up press flex flex-col items-center gap-1.5 rounded-xl border p-3 text-xs font-medium transition-colors",
                    active
                      ? "border-primary/40 bg-primary/15 text-primary"
                      : "border-border bg-surface text-muted-foreground",
                  )}
                >
                  <Icon className="h-5 w-5" />
                  <span className="truncate">{labelKey ? t(labelKey) : literal}</span>
                </button>
              )
            })}
          </div>

          {/* Boards */}
          <div>
            <div className="mb-2 flex items-center justify-between px-1">
              <span className="text-sm font-semibold uppercase tracking-wider text-muted-foreground">
                {t("boards")}
              </span>
              <button
                onClick={() => setAdding(true)}
                className="press rounded-md p-1 text-muted-foreground transition-colors hover:text-foreground"
                aria-label={t("addBoard")}
              >
                <Plus className="h-5 w-5" />
              </button>
            </div>

            <DndContext
              sensors={sensors}
              collisionDetection={closestCenter}
              onDragEnd={handleBoardDragEnd}
            >
              <SortableContext
                items={sortedBoards.map((b) => b.id)}
                strategy={verticalListSortingStrategy}
              >
                <ul className="flex max-h-[36vh] flex-col gap-1 overflow-y-auto">
                  {sortedBoards.map((board) => (
                    <SortableMobileBoard
                      key={board.id}
                      board={board}
                      active={board.id === boardId}
                      count={taskCount(board.id)}
                      onNavigate={() => onOpenChange(false)}
                      onDelete={() => {
                        deleteBoard(board.id)
                        if (board.id === boardId) navigate("/board")
                      }}
                    />
                  ))}

                  {adding && (
                    <li className="px-1 py-1">
                      <Input
                        autoFocus
                        value={newName}
                        onChange={(e) => setNewName(e.target.value)}
                        onBlur={handleCreate}
                        onKeyDown={(e) => {
                          if (e.nativeEvent.isComposing || e.keyCode === 229) return
                          if (e.key === "Enter") handleCreate()
                          if (e.key === "Escape") {
                            setNewName("")
                            setAdding(false)
                          }
                        }}
                        placeholder={t("boardName")}
                        className="h-9"
                      />
                    </li>
                  )}
                </ul>
              </SortableContext>
            </DndContext>
          </div>
        </div>
      </div>
    </div>
  )
}

function SortableMobileBoard({
  board,
  active,
  count,
  onNavigate,
  onDelete,
}: {
  board: Board
  active: boolean
  count: number
  onNavigate: () => void
  onDelete: () => void
}) {
  const { t } = useI18n()
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } =
    useSortable({ id: board.id })

  const style = {
    transform: CSS.Translate.toString(transform),
    transition,
  }

  return (
    <li ref={setNodeRef} style={style} className={cn("relative", isDragging && "z-10 opacity-80")}>
      <div
        className={cn(
          "flex items-center gap-1 rounded-lg pr-2 transition-colors",
          active ? "bg-sidebar-accent" : "hover:bg-sidebar-accent/60",
        )}
      >
        {/* Drag handle */}
        <button
          {...attributes}
          {...listeners}
          className="flex h-12 w-9 shrink-0 cursor-grab touch-none items-center justify-center text-muted-foreground active:cursor-grabbing"
          aria-label={`${t("moveBoard")} ${board.name}`}
        >
          <GripVertical className="h-5 w-5" />
        </button>

        <NavLink
          to={`/board/${board.id}`}
          onClick={onNavigate}
          className={cn(
            "flex flex-1 items-center gap-3 py-3.5 text-base transition-colors",
            active ? "font-medium text-sidebar-foreground" : "text-muted-foreground",
          )}
        >
          <span
            className="h-3 w-3 shrink-0 rounded-full"
            style={{
              backgroundColor: board.color,
              boxShadow: `0 0 8px ${board.color}66`,
            }}
          />
          <span className="flex-1 truncate">{board.name}</span>
          <span className="font-mono text-sm text-muted-foreground">{count}</span>
        </NavLink>

        <button
          onClick={(e) => {
            e.preventDefault()
            e.stopPropagation()
            onDelete()
          }}
          className="press rounded p-1.5 text-muted-foreground hover:text-destructive"
          aria-label={`${t("deleteBoard")} ${board.name}`}
        >
          <Trash2 className="h-4 w-4" />
        </button>
      </div>
    </li>
  )
}
