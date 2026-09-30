import { lazy, Suspense, useEffect, useRef, useState } from "react"
import { NavLink, useNavigate, useParams } from "react-router-dom"
import {
  DndContext,
  PointerSensor,
  closestCenter,
  rectIntersection,
  useDroppable,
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
  Archive,
  BarChart3,
  Calendar,
  Check,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  FolderPlus,
  LayoutList,
  LogOut,
  LogIn,
  MoreHorizontal,
  Plus,
  RotateCcw,
  Settings,
  Trash2,
  X,
} from "lucide-react"
import { motion, AnimatePresence } from "motion/react"
import { useUndo } from "@/shared/lib/undo"
import { withUndoBatch } from "@/shared/lib/undo-actions"
import { useShallow } from "zustand/react/shallow"
import { useStore } from "@/shared/lib/store"
import { guard } from "@/shared/lib/errors"
import { useAuth } from "@/features/auth/lib/auth"
import { useI18n } from "@/shared/lib/i18n"
import { isTypingTarget, useHotkeys } from "@/shared/lib/hotkeys"
import { supabaseConfigured } from "@/features/auth/lib/supabase"
import { Dialog, DialogContent, DialogTrigger } from "@/shared/ui/dialog"
// AuthPage (вместе с сессией Supabase) — в динамическом чанке: в локальном
// режиме он не нужен вовсе и не должен попадать в стартовый бандл.
const AuthPage = lazy(() =>
  import("@/features/auth/pages/auth-page").then((m) => ({ default: m.AuthPage })),
)
import { BOARD_COLORS, type Board, type Column, type Task } from "@/shared/lib/types"
import { cn } from "@/shared/lib/utils"
import { Button } from "@/shared/ui/button"
import { Input } from "@/shared/ui/input"
import { Popover, PopoverContent, PopoverTrigger } from "@/shared/ui/popover"

const TAB_KEY = "chronosmanager:sidebar:tab"
const COLLAPSED_KEY = "chronosmanager:sidebar:collapsed-groups"
/** id droppable-контейнера секции досок без группы. */
const UNGROUPED = "__none__"

type SidebarTab = "active" | "archive"

/**
 * Счётчик открытых задач по доскам с кэшем по ссылкам массивов стора.
 * Массивы обновляются иммутабельно, поэтому (tasks, columns) однозначно
 * определяют результат: пока ссылки те же, возвращается тот же Map и
 * zustand-селектор не вызывает перерисовку.
 */
const boardTaskCountsCache = new WeakMap<Task[], WeakMap<Column[], Map<string, number>>>()
function boardTaskCounts(tasks: Task[], columns: Column[]): Map<string, number> {
  let byColumns = boardTaskCountsCache.get(tasks)
  if (!byColumns) {
    byColumns = new WeakMap()
    boardTaskCountsCache.set(tasks, byColumns)
  }
  let counts = byColumns.get(columns)
  if (!counts) {
    counts = new Map()
    const boardByColumn = new Map<string, string>()
    for (const c of columns) boardByColumn.set(c.id, c.boardId)
    for (const t of tasks) {
      if (t.completedAt) continue
      const boardId = boardByColumn.get(t.columnId)
      if (boardId) counts.set(boardId, (counts.get(boardId) ?? 0) + 1)
    }
    byColumns.set(columns, counts)
  }
  return counts
}

interface BoardSection {
  /** null — доски без группы (рендерятся без заголовка). */
  name: string | null
  boards: Board[]
}

function sectionId(name: string | null): string {
  return `section:${name ?? UNGROUPED}`
}

/** UI-состояние сайдбара (таб, свёрнутые группы) — device-local. */
function loadCollapsed(): Record<string, boolean> {
  try {
    return JSON.parse(localStorage.getItem(COLLAPSED_KEY) ?? "{}") as Record<string, boolean>
  } catch {
    return {}
  }
}

export function Sidebar({
  open = false,
  onOpenChange,
}: {
  /** External toggle (e.g. the "toggle menu" hotkey) that pins the rail open. */
  open?: boolean
  onOpenChange?: (open: boolean) => void
} = {}) {
  const {
    boards,
    createBoard,
    renameBoard,
    setBoardColor,
    setBoardArchived,
    setBoardGroup,
    deleteBoard,
    reorderBoards,
  } = useStore(
    useShallow((s) => ({
      boards: s.boards,
      createBoard: s.createBoard,
      renameBoard: s.renameBoard,
      setBoardColor: s.setBoardColor,
      setBoardArchived: s.setBoardArchived,
      setBoardGroup: s.setBoardGroup,
      deleteBoard: s.deleteBoard,
      reorderBoards: s.reorderBoards,
    }))
  )
  // Счётчики задач по доскам — вместо подписки на весь activeTasks/columns:
  // селектор возвращает стабильный Map (кэш по ссылкам массивов), поэтому
  // сайдбар перерисовывается, только когда реально изменились счётчики,
  // а не на любую мутацию задачи.
  const taskCounts = useStore((s) => boardTaskCounts(s.activeTasks, s.columns))
  const { user, signOut } = useAuth()
  const { t } = useI18n()
  const { pushUndo } = useUndo()
  const hotkeys = useHotkeys()
  const navigate = useNavigate()
  const { boardId } = useParams()
  const [adding, setAdding] = useState(false)
  const [newName, setNewName] = useState("")
  const [authOpen, setAuthOpen] = useState(false)
  const [tab, setTab] = useState<SidebarTab>(() =>
    localStorage.getItem(TAB_KEY) === "archive" ? "archive" : "active",
  )
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>(loadCollapsed)
  // Number of open board menus. While any menu (or the add-board input) is
  // active we keep the sidebar pinned open, otherwise moving the mouse toward
  // the portalled popover would leave the hover zone and collapse the rail.
  const [openMenus, setOpenMenus] = useState(0)

  // Мультивыбор досок: Shift+ЛКМ выделяет несколько досок для массовых операций
  const [selectedBoards, setSelectedBoards] = useState<Set<string>>(new Set())
  const [groupPopoverOpen, setGroupPopoverOpen] = useState(false)
  const [bulkGroupName, setBulkGroupName] = useState("")

  const selectionActive = selectedBoards.size > 0
  // Pinned open when a menu/input is active OR when toggled externally by hotkey OR when boards are selected.
  const pinned = adding || openMenus > 0 || open || selectionActive || groupPopoverOpen

  const closeExternal = () => onOpenChange?.(false)

  const toggleBoardSelect = (id: string) => {
    setSelectedBoards((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const clearBoardSelection = () => setSelectedBoards(new Set())

  const handleBulkGroup = (targetGroup: string | null) => {
    const trimmed = targetGroup?.trim() || null
    withUndoBatch("actBoard", () => {
      for (const id of selectedBoards) {
        setBoardGroup(id, trimmed)
      }
    })
    setGroupPopoverOpen(false)
    setBulkGroupName("")
    clearBoardSelection()
  }

  const handleBulkArchive = () => {
    if (selectedBoards.size === 0) return
    const isArchiving = tab === "active"
    const count = selectedBoards.size
    withUndoBatch("actBoard", () => {
      for (const id of selectedBoards) {
        setBoardArchived(id, isArchiving)
      }
    })
    pushUndo({
      label: `${isArchiving ? t("archiveBoard") : t("restore")} (${count})`,
    })
    clearBoardSelection()
  }

  const handleBulkDelete = () => {
    if (selectedBoards.size === 0) return
    const ids = [...selectedBoards]
    withUndoBatch("actBoard", () => {
      for (const id of ids) {
        deleteBoard(id)
      }
    })
    if (boardId && ids.includes(boardId)) {
      navigate("/board")
    }
    pushUndo({
      label: `${t("deleteBoard")} (${ids.length})`,
    })
    clearBoardSelection()
  }

  useEffect(() => {
    localStorage.setItem(TAB_KEY, tab)
    setSelectedBoards(new Set())
  }, [tab])

  useEffect(() => {
    localStorage.setItem(COLLAPSED_KEY, JSON.stringify(collapsed))
  }, [collapsed])

  useEffect(() => {
    if (selectedBoards.size === 0) return
    const onKey = (e: KeyboardEvent) => {
      if (isTypingTarget(e)) return
      if (e.key === "Escape") {
        clearBoardSelection()
        return
      }
      const isDeleteKey =
        hotkeys.match(e) === "deleteSelected" ||
        e.code === "Delete" ||
        e.code === "Backspace" ||
        (!e.ctrlKey && !e.metaKey && !e.altKey && (e.code === "KeyD" || e.key === "d" || e.key === "D" || e.key === "в" || e.key === "В"))
      if (isDeleteKey) {
        e.preventDefault()
        handleBulkDelete()
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [selectedBoards.size, hotkeys, handleBulkDelete])

  const sortedBoards = [...boards].sort((a, b) => a.position - b.position)
  const activeBoards = sortedBoards.filter((b) => !b.archivedAt)
  const archivedBoards = sortedBoards.filter((b) => b.archivedAt)

  // Кластеры досок: без группы первыми, именованные группы — в порядке
  // первого вхождения (следуя глобальной сортировке по position).
  const sections: BoardSection[] = (() => {
    const ungrouped: Board[] = []
    const groups = new Map<string, Board[]>()
    for (const b of activeBoards) {
      if (!b.groupName) {
        ungrouped.push(b)
      } else {
        const arr = groups.get(b.groupName)
        if (arr) arr.push(b)
        else groups.set(b.groupName, [b])
      }
    }
    return [
      { name: null, boards: ungrouped },
      ...[...groups.entries()].map(([name, bs]) => ({ name, boards: bs })),
    ]
  })()

  const groupNames = [
    ...new Set(boards.map((b) => b.groupName).filter((g): g is string => !!g)),
  ].sort()

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
  )

  // Кастомная коллизия: сначала ищем попадание в секцию-droppable (rectIntersection),
  // потом fallback на closestCenter по доскам. Это позволяет тащить из группы
  // в ungrouped-секцию выше/ниже даже когда SortableContext разные.
  const customCollision: typeof closestCenter = (args) => {
    // Droppable-секции живут вне SortableContext, ищем их отдельно.
    const sectionDroppables = args.droppableContainers.filter((c) =>
      String(c.id).startsWith("section:"),
    )
    const sectionHit = rectIntersection({ ...args, droppableContainers: sectionDroppables })
    if (sectionHit.length > 0) return sectionHit
    return closestCenter(args)
  }

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event
    const dragged = activeBoards.find((b) => b.id === active.id)
    if (!dragged) return

    // Бросок за пределы любого droppable (over === null) или за пределы своей
    // группы при тяге вниз → убираем из группы (выносим в ungrouped).
    if (!over || active.id === over.id) {
      if (!over && dragged.groupName) {
        setBoardGroup(dragged.id, null)
      }
      return
    }

    const overId = String(over.id)

    // Целевая секция: дроп на заголовок/контейнер группы или на строку доски.
    let targetName: string | null | undefined
    if (overId.startsWith("section:")) {
      targetName = overId === sectionId(null) ? null : overId.slice("section:".length)
    } else {
      targetName = activeBoards.find((b) => b.id === overId)?.groupName ?? undefined
    }
    if (targetName === undefined) return

    // Дроп в другую секцию = перенос доски в другую группу/кластер.
    if (dragged.groupName !== targetName) {
      setBoardGroup(dragged.id, targetName)
      return
    }

    // Реордер внутри своей секции; позиции перенумеровываются по всему
    // видимому порядку секций, чтобы оставаться глобально уникальными.
    const section = sections.find((s) => s.name === targetName)
    if (!section) return
    const oldIndex = section.boards.findIndex((b) => b.id === active.id)
    const newIndex = section.boards.findIndex((b) => b.id === overId)
    if (oldIndex === -1 || newIndex === -1) return
    const moved = arrayMove(section.boards, oldIndex, newIndex)
    const ordered: Board[] = []
    for (const s of sections) {
      if (s.name === targetName) ordered.push(...moved)
      else ordered.push(...s.boards)
    }
    reorderBoards(ordered.map((b, i) => ({ ...b, position: i })))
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

  const startAdding = () => {
    setAdding(true)
    // Новая доска — активная: показываем ввод в табе Актив.
    setTab((prev) => (prev === "archive" ? "active" : prev))
  }

  const taskCount = (bid: string) => taskCounts.get(bid) ?? 0

  const menuCountProps = {
    onMenuOpenChange: (o: boolean) => setOpenMenus((n) => Math.max(0, o ? n + 1 : n - 1)),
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

      <div className="flex items-center justify-between gap-1 px-3 pb-1 pl-4">
        <span className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
          {t("boards")}
        </span>
        {/* Сегмент АКТИВ/АРХИВ — два режима отображения досок. */}
        <div
          role="tablist"
          aria-label={t("boards")}
          className="flex items-center rounded-md bg-muted/50 p-0.5"
        >
          <button
            role="tab"
            aria-selected={tab === "active"}
            onClick={() => setTab("active")}
            className={cn(
              "rounded px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide transition-colors",
              tab === "active"
                ? "bg-background text-foreground shadow-sm"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            {t("boardsActive")}
          </button>
          <button
            role="tab"
            aria-selected={tab === "archive"}
            onClick={() => setTab("archive")}
            className={cn(
              "flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide transition-colors",
              tab === "archive"
                ? "bg-background text-foreground shadow-sm"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            {t("archive")}
            {archivedBoards.length > 0 && (
              <span className="font-mono text-[9px] leading-none opacity-70">
                {archivedBoards.length}
              </span>
            )}
          </button>
        </div>
        <button
          onClick={startAdding}
          className="shrink-0 text-muted-foreground hover:text-foreground transition-colors"
          aria-label={t("addBoard")}
        >
          <Plus className="h-4 w-4" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto px-3 py-1">
        {tab === "active" ? (
          <DndContext
            sensors={sensors}
            collisionDetection={customCollision}
            onDragEnd={handleDragEnd}
          >
            {sections.map((section) => (
              <BoardSectionView
                key={section.name ?? UNGROUPED}
                section={section}
                collapsed={section.name !== null && !!collapsed[section.name]}
                onToggleCollapse={
                  section.name
                    ? () =>
                        setCollapsed((prev) => ({
                          ...prev,
                          [section.name!]: !prev[section.name!],
                        }))
                    : undefined
                }
              >
                {section.name === null && adding && (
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
                {section.boards.map((board) => (
                  <SortableBoardRow
                    key={board.id}
                    board={board}
                    active={board.id === boardId}
                    count={taskCount(board.id)}
                    groupNames={groupNames}
                    selected={selectedBoards.has(board.id)}
                    selectionActive={selectionActive}
                    onToggleSelect={toggleBoardSelect}
                    onRename={(name) => renameBoard(board.id, name)}
                    onColor={(color) => setBoardColor(board.id, color)}
                    onArchive={() => setBoardArchived(board.id, true)}
                    onGroup={(name) => setBoardGroup(board.id, name)}
                    onDelete={() => {
                      deleteBoard(board.id)
                      if (board.id === boardId) navigate("/board")
                    }}
                    {...menuCountProps}
                  />
                ))}
              </BoardSectionView>
            ))}
          </DndContext>
        ) : (
          <ul className="flex flex-col gap-0.5">
            {archivedBoards.length === 0 && (
              <li className="px-2 py-3 text-xs text-muted-foreground">{t("archiveEmpty")}</li>
            )}
            {archivedBoards.map((board) => (
              <ArchivedBoardRow
                key={board.id}
                board={board}
                active={board.id === boardId}
                count={taskCount(board.id)}
                groupNames={groupNames}
                selected={selectedBoards.has(board.id)}
                selectionActive={selectionActive}
                onToggleSelect={toggleBoardSelect}
                onRename={(name) => renameBoard(board.id, name)}
                onColor={(color) => setBoardColor(board.id, color)}
                onRestore={() => setBoardArchived(board.id, false)}
                onGroup={(name) => setBoardGroup(board.id, name)}
                onDelete={() => {
                  deleteBoard(board.id)
                  if (board.id === boardId) navigate("/board")
                }}
                {...menuCountProps}
              />
            ))}
          </ul>
        )}
      </div>

      {/* Панель массовых действий над выбранными досками */}
      <AnimatePresence>
        {selectionActive && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            transition={{ duration: 0.18 }}
            className="border-t border-border/80 bg-sidebar-accent/40 p-2.5"
          >
            <div className="flex items-center justify-between pb-2">
              <span
                aria-label={t("selectedBoards")}
                className="flex items-center gap-1.5 font-mono text-xs font-semibold text-primary"
              >
                <CheckSquare className="h-3.5 w-3.5" />
                <span>{selectedBoards.size}</span>
              </span>
              <button
                onClick={clearBoardSelection}
                className="rounded p-1 text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-foreground"
                aria-label={t("clearSelection")}
                title={t("clearSelection")}
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
            <div className="flex items-center gap-1">
              <Popover open={groupPopoverOpen} onOpenChange={setGroupPopoverOpen}>
                <PopoverTrigger asChild>
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-7 flex-1 gap-1 px-2 text-xs"
                    aria-label={t("mergeToGroup")}
                    title={t("mergeToGroup")}
                  >
                    <FolderPlus className="h-3.5 w-3.5 shrink-0" />
                    <span className="truncate">{t("mergeToGroup")}</span>
                  </Button>
                </PopoverTrigger>
                <PopoverContent side="top" align="start" className="w-56 p-2">
                  <div className="flex flex-col gap-2">
                    <span className="text-xs font-semibold text-foreground">
                      {t("mergeToGroup")}
                    </span>
                    <div className="flex gap-1">
                      <Input
                        value={bulkGroupName}
                        onChange={(e) => setBulkGroupName(e.target.value)}
                        placeholder={t("boardGroup")}
                        className="h-7 text-xs"
                        onKeyDown={(e) => {
                          if (e.nativeEvent.isComposing || e.keyCode === 229) return
                          if (e.key === "Enter") {
                            handleBulkGroup(bulkGroupName)
                          }
                        }}
                      />
                      <Button
                        size="sm"
                        className="h-7 px-2 text-xs"
                        onClick={() => handleBulkGroup(bulkGroupName)}
                      >
                        OK
                      </Button>
                    </div>
                    {groupNames.length > 0 && (
                      <div className="flex max-h-32 flex-col gap-1 overflow-y-auto border-t border-border/50 pt-1">
                        <span className="text-[10px] font-semibold uppercase text-muted-foreground">
                          {t("boardGroup")}
                        </span>
                        {groupNames.map((gn) => (
                          <button
                            key={gn}
                            onClick={() => handleBulkGroup(gn)}
                            className="flex w-full items-center rounded px-1.5 py-1 text-left text-xs transition-colors hover:bg-accent"
                          >
                            <span className="truncate">{gn}</span>
                          </button>
                        ))}
                      </div>
                    )}
                    <button
                      onClick={() => handleBulkGroup(null)}
                      className="flex items-center gap-1.5 rounded px-1.5 py-1 text-xs text-muted-foreground transition-colors hover:bg-accent"
                    >
                      <RotateCcw className="h-3 w-3" />
                      {t("noGroup")}
                    </button>
                  </div>
                </PopoverContent>
              </Popover>

              <Button
                variant="outline"
                size="sm"
                className="h-7 px-2 text-xs"
                onClick={handleBulkArchive}
                title={tab === "active" ? t("archiveBoard") : t("restore")}
                aria-label={tab === "active" ? t("archiveBoard") : t("restore")}
              >
                {tab === "active" ? (
                  <Archive className="h-3.5 w-3.5" />
                ) : (
                  <RotateCcw className="h-3.5 w-3.5" />
                )}
              </Button>

              <Button
                variant="outline"
                size="sm"
                className="h-7 px-2 text-xs text-destructive hover:bg-destructive/10 hover:text-destructive"
                onClick={handleBulkDelete}
                title={t("deleteSelected")}
                aria-label={t("deleteSelected")}
              >
                <Trash2 className="h-3.5 w-3.5" />
              </Button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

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
                <Suspense fallback={null}>
                  <AuthPage modal onSuccess={() => setAuthOpen(false)} />
                </Suspense>
              </DialogContent>
            </Dialog>
          )
        )}
      </div>
      </aside>
    </div>
  )
}

/**
 * Секция-кластер досок: для именованной группы рисует схлопываемый заголовок;
 * контейнер — droppable-цель для переноса доски между группами.
 */
function BoardSectionView({
  section,
  collapsed,
  onToggleCollapse,
  children,
}: {
  section: BoardSection
  collapsed: boolean
  onToggleCollapse?: () => void
  children: React.ReactNode
}) {
  const { t } = useI18n()
  const { setNodeRef, isOver } = useDroppable({ id: sectionId(section.name) })

  return (
    <div
      ref={setNodeRef}
      className={cn(
        "transition-colors",
        section.name === null && "min-h-[8px]",
        isOver && "rounded-lg bg-sidebar-accent/50 ring-1 ring-primary/50",
      )}
    >
      {section.name !== null && (
        <button
          onClick={onToggleCollapse}
          aria-label={t("collapseGroup")}
          aria-expanded={!collapsed}
          className="mt-1.5 flex w-full items-center gap-1 rounded-md px-1.5 py-1 text-left text-[10px] font-medium uppercase tracking-wider text-muted-foreground/80 transition-colors hover:text-foreground"
        >
          {collapsed ? (
            <ChevronRight className="h-3 w-3 shrink-0" />
          ) : (
            <ChevronDown className="h-3 w-3 shrink-0" />
          )}
          <span className="min-w-0 flex-1 truncate">{section.name}</span>
          <span className="font-mono text-[9px] opacity-70">{section.boards.length}</span>
        </button>
      )}
      {!collapsed && (
        <SortableContext
          items={section.boards.map((b) => b.id)}
          strategy={verticalListSortingStrategy}
        >
          <ul className="flex flex-col gap-0.5">{children}</ul>
        </SortableContext>
      )}
    </div>
  )
}

interface BoardRowActions {
  onRename: (name: string) => void
  onColor: (color: string) => void
  onGroup: (name: string | null) => void
  onDelete: () => void
  onMenuOpenChange: (open: boolean) => void
  groupNames: string[]
  selected?: boolean
  selectionActive?: boolean
  onToggleSelect?: (id: string) => void
}

interface SortableBoardRowProps extends BoardRowActions {
  board: Board
  active: boolean
  count: number
  onArchive: () => void
}

function SortableBoardRow({
  board,
  active,
  count,
  onRename,
  onColor,
  onArchive,
  onGroup,
  onDelete,
  onMenuOpenChange,
  groupNames,
  selected = false,
  selectionActive = false,
  onToggleSelect,
}: SortableBoardRowProps) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } =
    useSortable({ id: board.id })

  const style = {
    transform: CSS.Translate.toString(transform),
    transition,
  }

  // Окно подавления клика: после ПКМ в некоторых окружениях долетает
  // фантомный click — он не должен навигировать (идиома task-card).
  const suppressClickUntil = useRef(0)
  const [menuOpen, setMenuOpen] = useState(false)
  const handleMenuOpenChange = (o: boolean) => {
    setMenuOpen(o)
    onMenuOpenChange(o)
  }

  return (
    <li
      ref={setNodeRef}
      style={style}
      className={cn("group relative", isDragging && "z-10 opacity-80")}
      onContextMenu={(e) => {
        // Shift + ПКМ — выделение доски, как и Shift + ЛКМ
        if (e.shiftKey && onToggleSelect) {
          e.preventDefault()
          suppressClickUntil.current = Date.now() + 500
          onToggleSelect(board.id)
          return
        }
        // ПКМ по строке открывает меню доски вместо нативного меню браузера.
        e.preventDefault()
        suppressClickUntil.current = Date.now() + 500
        handleMenuOpenChange(true)
      }}
    >
      {/* Drag за всю строку: attributes/listeners на NavLink; клик без
          смещения (>5px) не активирует сенсор и навигация сохраняется. */}
      <NavLink
        to={`/board/${board.id}`}
        {...attributes}
        {...listeners}
        role="link"
        draggable={false}
        onClick={(e) => {
          if (Date.now() < suppressClickUntil.current) {
            e.preventDefault()
            e.stopPropagation()
            return
          }
          if ((e.shiftKey || selectionActive) && onToggleSelect) {
            e.preventDefault()
            e.stopPropagation()
            onToggleSelect(board.id)
            return
          }
        }}
        className={cn(
          "relative flex cursor-grab select-none items-center gap-2.5 rounded-lg py-2 pl-3 pr-3 text-sm transition-colors active:cursor-grabbing",
          selected
            ? "bg-primary/20 text-sidebar-foreground ring-1 ring-primary/60 font-medium"
            : active
              ? "bg-sidebar-accent font-medium text-sidebar-foreground before:absolute before:inset-y-1.5 before:left-0 before:w-[3px] before:rounded-full before:bg-primary"
              : "text-muted-foreground hover:bg-sidebar-accent/60 hover:text-sidebar-foreground",
        )}
      >
        {selected ? (
          <span
            className="flex h-2.5 w-2.5 shrink-0 items-center justify-center rounded-full text-white"
            style={{ backgroundColor: board.color }}
          >
            <Check className="h-2 w-2 stroke-[3]" />
          </span>
        ) : (
          <span
            className="h-2.5 w-2.5 shrink-0 rounded-full"
            style={{
              backgroundColor: board.color,
              boxShadow: `0 0 8px ${board.color}66`,
            }}
          />
        )}
        <span className="flex-1 truncate">{board.name}</span>
        <span className="font-mono text-[11px] text-muted-foreground">{count}</span>
      </NavLink>

      <BoardMenu
        board={board}
        archived={false}
        groupNames={groupNames}
        onRename={onRename}
        onColor={onColor}
        onGroup={onGroup}
        onToggleArchive={onArchive}
        onDelete={onDelete}
        open={menuOpen}
        onOpenChange={handleMenuOpenChange}
      />
    </li>
  )
}

interface ArchivedBoardRowProps extends BoardRowActions {
  board: Board
  active: boolean
  count: number
  onRestore: () => void
}

function ArchivedBoardRow({
  board,
  active,
  count,
  onRename,
  onColor,
  onRestore,
  onGroup,
  onDelete,
  onMenuOpenChange,
  groupNames,
  selected = false,
  selectionActive = false,
  onToggleSelect,
}: ArchivedBoardRowProps) {
  // Окно подавления клика после ПКМ — фантомный click не должен навигировать.
  const suppressClickUntil = useRef(0)
  const [menuOpen, setMenuOpen] = useState(false)
  const handleMenuOpenChange = (o: boolean) => {
    setMenuOpen(o)
    onMenuOpenChange(o)
  }

  return (
    <li
      className="group relative"
      onContextMenu={(e) => {
        if (e.shiftKey && onToggleSelect) {
          e.preventDefault()
          suppressClickUntil.current = Date.now() + 500
          onToggleSelect(board.id)
          return
        }
        // ПКМ по строке открывает меню доски вместо нативного меню браузера.
        e.preventDefault()
        suppressClickUntil.current = Date.now() + 500
        handleMenuOpenChange(true)
      }}
    >
      <NavLink
        to={`/board/${board.id}`}
        onClick={(e) => {
          if (Date.now() < suppressClickUntil.current) {
            e.preventDefault()
            e.stopPropagation()
            return
          }
          if ((e.shiftKey || selectionActive) && onToggleSelect) {
            e.preventDefault()
            e.stopPropagation()
            onToggleSelect(board.id)
            return
          }
        }}
        className={cn(
          "relative flex items-center gap-2.5 rounded-lg py-2 pl-3 pr-3 text-sm transition-colors",
          selected
            ? "bg-primary/20 text-sidebar-foreground ring-1 ring-primary/60 font-medium"
            : active
              ? "bg-sidebar-accent font-medium text-sidebar-foreground before:absolute before:inset-y-1.5 before:left-0 before:w-[3px] before:rounded-full before:bg-primary"
              : "text-muted-foreground/70 hover:bg-sidebar-accent/60 hover:text-sidebar-foreground",
        )}
      >
        {selected ? (
          <span
            className="flex h-2.5 w-2.5 shrink-0 items-center justify-center rounded-full text-white"
            style={{ backgroundColor: board.color }}
          >
            <Check className="h-2 w-2 stroke-[3]" />
          </span>
        ) : (
          <span
            className="h-2.5 w-2.5 shrink-0 rounded-full opacity-50"
            style={{ backgroundColor: board.color }}
          />
        )}
        <span className="flex-1 truncate">{board.name}</span>
        <span className="font-mono text-[11px] text-muted-foreground">{count}</span>
      </NavLink>

      <BoardMenu
        board={board}
        archived
        groupNames={groupNames}
        onRename={onRename}
        onColor={onColor}
        onGroup={onGroup}
        onToggleArchive={onRestore}
        onDelete={onDelete}
        open={menuOpen}
        onOpenChange={handleMenuOpenChange}
      />
    </li>
  )
}

interface BoardMenuProps {
  board: Board
  archived: boolean
  /** Актив: onToggleArchive архивирует; архив: восстанавливает. */
  onToggleArchive: () => void
  /** Открытое состояние живёт в строке: триггеры — ⋯-кнопка и ПКМ по строке. */
  open: boolean
  onOpenChange: (open: boolean) => void
  groupNames: string[]
  onRename: (name: string) => void
  onColor: (color: string) => void
  onGroup: (name: string | null) => void
  onDelete: () => void
}

function BoardMenu({
  board,
  archived,
  groupNames,
  onRename,
  onColor,
  onGroup,
  onToggleArchive,
  onDelete,
  open,
  onOpenChange,
}: BoardMenuProps) {
  const { t } = useI18n()
  const [name, setName] = useState(board.name)
  const [group, setGroup] = useState(board.groupName ?? "")

  const close = () => onOpenChange(false)

  return (
    <Popover
      open={open}
      onOpenChange={(o) => {
        if (o) {
          setName(board.name)
          setGroup(board.groupName ?? "")
        }
        onOpenChange(o)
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
                close()
              }
            }}
            onBlur={() => {
              const trimmed = name.trim() || board.name
              if (trimmed !== board.name) onRename(trimmed)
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
          {/* Кластеризация: имя группы; пустое значение убирает доску из группы. */}
          <Input
            value={group}
            list={`board-groups-${board.id}`}
            onChange={(e) => setGroup(e.target.value)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || e.keyCode === 229) return
              if (e.key === "Enter") {
                onGroup(group.trim() || null)
                close()
              }
            }}
            onBlur={() => {
              const trimmed = group.trim() || null
              if (trimmed !== board.groupName) onGroup(trimmed)
            }}
            placeholder={t("boardGroup")}
            className="h-8 text-xs"
          />
          <datalist id={`board-groups-${board.id}`}>
            {groupNames.map((g) => (
              <option key={g} value={g} />
            ))}
          </datalist>
          {board.groupName && (
            <button
              onClick={() => {
                onGroup(null)
                close()
              }}
              className="flex items-center gap-2 rounded-md px-2 py-1.5 text-sm text-muted-foreground transition-colors hover:bg-muted/40"
            >
              <RotateCcw className="h-4 w-4" />
              {t("noGroup")}
            </button>
          )}
          <div className="h-px bg-border" />
          <button
            onClick={() => {
              onToggleArchive()
              close()
            }}
            className="flex items-center gap-2 rounded-md px-2 py-1.5 text-sm transition-colors hover:bg-muted/40"
          >
            {archived ? (
              <>
                <RotateCcw className="h-4 w-4" />
                {t("restore")}
              </>
            ) : (
              <>
                <Archive className="h-4 w-4" />
                {t("archiveBoard")}
              </>
            )}
          </button>
          <button
            onClick={() => {
              onDelete()
              close()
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
