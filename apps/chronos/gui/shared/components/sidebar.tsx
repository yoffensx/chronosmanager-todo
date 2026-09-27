import { useState } from "react"
import { NavLink, useNavigate, useParams } from "react-router-dom"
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
import {
  BarChart3,
  Calendar,
  GripVertical,
  LayoutList,
  LogOut,
  LogIn,
  MoreHorizontal,
  Plus,
  Settings,
  Trash2,
} from "lucide-react"
import { useShallow } from "zustand/react/shallow"
import { useStore } from "@/shared/lib/store"
import { guard } from "@/shared/lib/errors"
import { useAuth } from "@/features/auth/lib/auth"
import { useI18n } from "@/shared/lib/i18n"
import { supabaseConfigured } from "@/features/auth/lib/supabase"
import { Dialog, DialogContent, DialogTrigger } from "@/shared/ui/dialog"
import { AuthPage } from "@/features/auth/pages/auth-page"
import { BOARD_COLORS, type Board } from "@/shared/lib/types"
import { cn } from "@/shared/lib/utils"
import { Button } from "@/shared/ui/button"
import { Input } from "@/shared/ui/input"
import { Popover, PopoverContent, PopoverTrigger } from "@/shared/ui/popover"

export function Sidebar({
  open = false,
  onOpenChange,
}: {
  /** External toggle (e.g. the "toggle menu" hotkey) that pins the rail open. */
  open?: boolean
  onOpenChange?: (open: boolean) => void
} = {}) {
  const { boards, columns, activeTasks: tasks, createBoard, renameBoard, setBoardColor, deleteBoard, reorderBoards } =
    useStore(
      useShallow((s) => ({
        boards: s.boards,
        columns: s.columns,
        activeTasks: s.activeTasks,
        createBoard: s.createBoard,
        renameBoard: s.renameBoard,
        setBoardColor: s.setBoardColor,
        deleteBoard: s.deleteBoard,
        reorderBoards: s.reorderBoards,
      }))
    )
  const { user, signOut } = useAuth()
  const { t } = useI18n()
  const navigate = useNavigate()
  const { boardId } = useParams()
  const [adding, setAdding] = useState(false)
  const [newName, setNewName] = useState("")
  const [authOpen, setAuthOpen] = useState(false)
  // Number of open board menus. While any menu (or the add-board input) is
  // active we keep the sidebar pinned open, otherwise moving the mouse toward
  // the portalled popover would leave the hover zone and collapse the rail.
  const [openMenus, setOpenMenus] = useState(0)
  // Pinned open when a menu/input is active OR when toggled externally by hotkey.
  const pinned = adding || openMenus > 0 || open

  const closeExternal = () => onOpenChange?.(false)

  const sortedBoards = [...boards].sort((a, b) => a.position - b.position)

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
  )

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event
    if (!over || active.id === over.id) return
    const oldIndex = sortedBoards.findIndex((b) => b.id === active.id)
    const newIndex = sortedBoards.findIndex((b) => b.id === over.id)
    if (oldIndex === -1 || newIndex === -1) return
    const reordered = arrayMove(sortedBoards, oldIndex, newIndex)
    reorderBoards(reordered.map((b, i) => ({ ...b, position: i })))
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
    })
  }

  const taskCount = (bid: string) => {
    const colIds = columns.filter((c) => c.boardId === bid).map((c) => c.id)
    return tasks.filter((t) => colIds.includes(t.columnId) && !t.completedAt).length
  }

  return (
    <div data-sidebar className="group/rail fixed left-0 top-0 z-50 hidden h-full md:block">
      {/* Hover trigger strip on the very left edge, with a discoverable handle */}
      <div className="flex h-full w-5 items-center">
        <span className="ml-1 h-16 w-1 rounded-full bg-border transition-all duration-200 group-hover/rail:h-24 group-hover/rail:bg-primary/60" />
      </div>

      {/* Floating island — hidden off-screen, slides in on hover or when pinned */}
      <aside
        className={cn(
          "absolute left-2 top-2 bottom-2 flex w-64 flex-col overflow-hidden rounded-2xl border border-sidebar-border bg-sidebar backdrop-blur-xl text-sidebar-foreground shadow-2xl transition-all duration-300 ease-out group-hover/rail:translate-x-0 group-hover/rail:opacity-100",
          pinned
            ? "translate-x-0 opacity-100"
            : "-translate-x-[calc(100%+1rem)] opacity-0",
        )}
        onClick={(e) => {
          // Dismiss a hotkey-pinned rail once the user follows a link.
          if (open && (e.target as HTMLElement).closest("a")) closeExternal()
        }}
      >
      <nav className="px-3 pb-3 pt-4">
        <NavLink
          to="/calendar"
          className={({ isActive }) =>
            cn(
              "flex items-center gap-2.5 rounded-md px-3 py-2 text-sm font-medium transition-colors",
              isActive
                ? "bg-primary/15 text-primary"
                : "text-muted-foreground hover:bg-sidebar-accent hover:text-sidebar-foreground",
            )
          }
        >
          <Calendar className="h-4 w-4" />
          {t("calendar")}
        </NavLink>
        <NavLink
          to="/stats"
          className={({ isActive }) =>
            cn(
              "flex items-center gap-2.5 rounded-md px-3 py-2 text-sm font-medium transition-colors",
              isActive
                ? "bg-primary/15 text-primary"
                : "text-muted-foreground hover:bg-sidebar-accent hover:text-sidebar-foreground",
            )
          }
        >
          <BarChart3 className="h-4 w-4" />
          {t("stats")}
        </NavLink>
        <NavLink
          to="/views"
          className={({ isActive }) =>
            cn(
              "flex items-center gap-2.5 rounded-md px-3 py-2 text-sm font-medium transition-colors",
              isActive
                ? "bg-primary/15 text-primary"
                : "text-muted-foreground hover:bg-sidebar-accent hover:text-sidebar-foreground",
            )
          }
        >
          <LayoutList className="h-4 w-4" />
          Todo
        </NavLink>
        <NavLink
          to="/settings"
          className={({ isActive }) =>
            cn(
              "flex items-center gap-2.5 rounded-md px-3 py-2 text-sm font-medium transition-colors",
              isActive
                ? "bg-primary/15 text-primary"
                : "text-muted-foreground hover:bg-sidebar-accent hover:text-sidebar-foreground",
            )
          }
        >
          <Settings className="h-4 w-4" />
          {t("settings")}
        </NavLink>
      </nav>

      <div className="flex items-center justify-between px-4 pb-1">
        <span className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
          {t("boards")}
        </span>
        <button
          onClick={() => setAdding(true)}
          className="text-muted-foreground hover:text-foreground transition-colors"
          aria-label={t("addBoard")}
        >
          <Plus className="h-4 w-4" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto px-3 py-1">
        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          onDragEnd={handleDragEnd}
        >
          <SortableContext
            items={sortedBoards.map((b) => b.id)}
            strategy={verticalListSortingStrategy}
          >
            <ul className="flex flex-col gap-0.5">
              {sortedBoards.map((board) => (
                <SortableBoardRow
                  key={board.id}
                  board={board}
                  active={board.id === boardId}
                  count={taskCount(board.id)}
                  onRename={(name) => renameBoard(board.id, name)}
                  onColor={(color) => setBoardColor(board.id, color)}
                  onDelete={() => {
                    deleteBoard(board.id)
                    if (board.id === boardId) navigate("/board")
                  }}
                  onMenuOpenChange={(o) =>
                    setOpenMenus((n) => Math.max(0, o ? n + 1 : n - 1))
                  }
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
                    className="h-8"
                  />
                </li>
              )}
            </ul>
          </SortableContext>
        </DndContext>
      </div>

      <div className="flex flex-col gap-1 border-t border-sidebar-border p-3">
        {user ? (
          <div className="mt-1 flex items-center gap-2 rounded-lg border border-border/50 bg-muted/30 px-2 py-1.5">
            <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary/20 text-[11px] font-semibold text-primary uppercase">
              {(user.user_metadata?.full_name as string || user.email || "?").charAt(0)}
            </div>
            <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
              {(user.user_metadata?.full_name as string) || user.email}
            </span>
            <button
              onClick={() => signOut()}
              title={t("signOut")}
              className="shrink-0 text-muted-foreground/60 transition-colors hover:text-destructive"
            >
              <LogOut className="h-3.5 w-3.5" />
            </button>
          </div>
        ) : (
          supabaseConfigured && (
            <Dialog open={authOpen} onOpenChange={setAuthOpen}>
              <DialogTrigger asChild>
                <button
                  className="press mt-1 flex w-full items-center justify-center gap-2 rounded-lg border border-border/50 bg-muted/10 px-2 py-1.5 text-xs text-muted-foreground transition-colors hover:bg-muted/30 hover:text-foreground"
                >
                  <LogIn className="h-3.5 w-3.5 text-primary" />
                  <span>{t("signIn")}</span>
                </button>
              </DialogTrigger>
              <DialogContent className="sm:max-w-sm border-border bg-card p-6 shadow-2xl rounded-2xl">
                <AuthPage modal onSuccess={() => setAuthOpen(false)} />
              </DialogContent>
            </Dialog>
          )
        )}
      </div>
      </aside>
    </div>
  )
}

interface SortableBoardRowProps {
  board: Board
  active: boolean
  count: number
  onRename: (name: string) => void
  onColor: (color: string) => void
  onDelete: () => void
  onMenuOpenChange: (open: boolean) => void
}

function SortableBoardRow({
  board,
  active,
  count,
  onRename,
  onColor,
  onDelete,
  onMenuOpenChange,
}: SortableBoardRowProps) {
  const { t } = useI18n()
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } =
    useSortable({ id: board.id })

  const style = {
    transform: CSS.Translate.toString(transform),
    transition,
  }

  return (
    <li
      ref={setNodeRef}
      style={style}
      className={cn("group relative", isDragging && "z-10 opacity-80")}
    >
      {/* Drag handle */}
      <button
        {...attributes}
        {...listeners}
        className="absolute left-0 top-1/2 z-10 flex h-7 w-5 -translate-y-1/2 cursor-grab touch-none items-center justify-center text-muted-foreground opacity-0 transition-opacity hover:text-foreground group-hover:opacity-100 active:cursor-grabbing"
        aria-label={`${t("moveBoard")} ${board.name}`}
      >
        <GripVertical className="h-3.5 w-3.5" />
      </button>

      <NavLink
        to={`/board/${board.id}`}
        className={cn(
          "relative flex items-center gap-2.5 rounded-lg py-2 pl-5 pr-3 text-sm transition-colors",
          active
            ? "bg-sidebar-accent font-medium text-sidebar-foreground before:absolute before:inset-y-1.5 before:left-0 before:w-[3px] before:rounded-full before:bg-primary"
            : "text-muted-foreground hover:bg-sidebar-accent/60 hover:text-sidebar-foreground",
        )}
      >
        <span
          className="h-2.5 w-2.5 shrink-0 rounded-full"
          style={{
            backgroundColor: board.color,
            boxShadow: `0 0 8px ${board.color}66`,
          }}
        />
        <span className="flex-1 truncate">{board.name}</span>
        <span className="font-mono text-[11px] text-muted-foreground">{count}</span>
      </NavLink>

      <BoardMenu
        board={board}
        onRename={onRename}
        onColor={onColor}
        onDelete={onDelete}
        onMenuOpenChange={onMenuOpenChange}
      />
    </li>
  )
}

interface BoardMenuProps {
  board: { id: string; name: string; color: string }
  onRename: (name: string) => void
  onColor: (color: string) => void
  onDelete: () => void
  onMenuOpenChange: (open: boolean) => void
}

function BoardMenu({ board, onRename, onColor, onDelete, onMenuOpenChange }: BoardMenuProps) {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  const [name, setName] = useState(board.name)

  return (
    <Popover
      open={open}
      onOpenChange={(o) => {
        setOpen(o)
        onMenuOpenChange(o)
        if (o) setName(board.name)
      }}
    >
      <PopoverTrigger asChild>
        <button
          className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-1 text-muted-foreground opacity-0 transition-opacity hover:bg-background hover:text-foreground group-hover:opacity-100 data-[state=open]:opacity-100"
          aria-label={t("boardMenu")}
        >
          <MoreHorizontal className="h-4 w-4" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-56">
        <div className="flex flex-col gap-2">
          <Input
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || e.keyCode === 229) return
              if (e.key === "Enter") {
                onRename(name.trim() || board.name)
                setOpen(false)
                onMenuOpenChange(false)
              }
            }}
            className="h-8"
          />
          <div className="flex items-center gap-1.5 px-0.5">
            {BOARD_COLORS.map((c) => (
              <button
                key={c}
                onClick={() => onColor(c)}
                className={cn(
                  "h-5 w-5 rounded-full border-2 transition-transform hover:scale-110",
                  board.color === c ? "border-foreground" : "border-transparent",
                )}
                style={{ backgroundColor: c }}
                aria-label={`${t("color")} ${c}`}
              />
            ))}
          </div>
          <div className="h-px bg-border" />
          <button
            onClick={() => {
              onDelete()
              setOpen(false)
              onMenuOpenChange(false)
            }}
            className="flex items-center gap-2 rounded-md px-2 py-1.5 text-sm text-destructive transition-colors hover:bg-destructive/10"
          >
            <Trash2 className="h-4 w-4" />
            {t("deleteBoard")}
          </button>
        </div>
      </PopoverContent>
    </Popover>
  )
}
