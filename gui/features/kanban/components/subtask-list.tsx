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
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable"
import { CSS } from "@dnd-kit/utilities"
import { ArrowUpRight, CalendarClock, GripVertical, Trash2 } from "lucide-react"
import { useShallow } from "zustand/react/shallow"
import { useStore } from "@/shared/lib/store"
import { useI18n } from "@/shared/lib/i18n"
import { formatDue } from "@/shared/lib/dates"
import type { Subtask, Task } from "@/shared/lib/types"
import { cn } from "@/shared/lib/utils"
import { Checkbox } from "@/shared/ui/checkbox"
import { Calendar } from "@/shared/ui/date-picker"
import { Popover, PopoverContent, PopoverTrigger } from "@/shared/ui/popover"

export function SubtaskList({ task }: { task: Task }) {
  const reorderSubtasks = useStore((s) => s.reorderSubtasks)
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
  )

  const sorted = task.subtasks.slice().sort((a, b) => a.position - b.position)

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event
    if (!over || active.id === over.id) return
    const ids = sorted.map((s) => s.id)
    const from = ids.indexOf(String(active.id))
    const to = ids.indexOf(String(over.id))
    if (from === -1 || to === -1) return
    ids.splice(to, 0, ...ids.splice(from, 1))
    reorderSubtasks(task.id, ids)
  }

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      onDragEnd={handleDragEnd}
    >
      <SortableContext
        items={sorted.map((s) => s.id)}
        strategy={verticalListSortingStrategy}
      >
        <ul className="flex flex-col gap-1">
          {sorted.map((st) => (
            <SubtaskRow key={st.id} subtask={st} />
          ))}
        </ul>
      </SortableContext>
    </DndContext>
  )
}

function SubtaskRow({ subtask: st }: { subtask: Subtask }) {
  const {
    toggleSubtask,
    updateSubtaskTitle,
    setSubtaskDueDate,
    promoteSubtask,
    deleteSubtask,
  } = useStore(
    useShallow((s) => ({
      toggleSubtask: s.toggleSubtask,
      updateSubtaskTitle: s.updateSubtaskTitle,
      setSubtaskDueDate: s.setSubtaskDueDate,
      promoteSubtask: s.promoteSubtask,
      deleteSubtask: s.deleteSubtask,
    }))
  )
  const { t } = useI18n()
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } =
    useSortable({ id: st.id })

  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={cn(
        "group flex items-center gap-1.5 rounded-md px-1 py-1.5 transition-colors hover:bg-accent",
        isDragging && "z-10 bg-accent opacity-80 shadow-lg",
      )}
    >
      <button
        {...attributes}
        {...listeners}
        className="cursor-grab touch-none rounded p-0.5 text-muted-foreground/40 opacity-0 transition-opacity hover:text-muted-foreground active:cursor-grabbing group-hover:opacity-100"
        aria-label={t("dragSubtask")}
      >
        <GripVertical className="h-3.5 w-3.5" />
      </button>
 
      <Checkbox
        checked={st.done}
        onCheckedChange={(c) => toggleSubtask(st.id, c === true)}
      />
 
      <input
        defaultValue={st.title}
        onBlur={(e) => {
          const v = e.target.value.trim()
          if (v && v !== st.title) updateSubtaskTitle(st.id, v)
        }}
        className={cn(
          "min-w-0 flex-1 bg-transparent text-sm outline-none",
          st.done && "text-muted-foreground line-through",
        )}
      />

      {/* Due date chip / picker */}
      <Popover>
        <PopoverTrigger asChild>
          <button
            className={cn(
              "inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-mono text-[10px] transition-colors",
              st.dueDate
                ? "text-muted-foreground hover:text-foreground"
                : "text-muted-foreground/50 opacity-0 hover:text-foreground group-hover:opacity-100",
            )}
            aria-label={t("subtaskDeadline")}
          >
            <CalendarClock className="h-3 w-3" />
            {st.dueDate ? formatDue(st.dueDate, false) : t("dueShort")}
          </button>
        </PopoverTrigger>
        <PopoverContent align="end" className="w-[17rem] p-3">
          <div className="flex flex-col gap-3">
            <Calendar
              value={st.dueDate}
              onChange={({ date }) => setSubtaskDueDate(st.id, date)}
            />
            {st.dueDate && (
              <button
                onClick={() => setSubtaskDueDate(st.id, null)}
                className="self-start text-xs text-muted-foreground hover:text-destructive"
              >
                {t("removeDue")}
              </button>
            )}
          </div>
        </PopoverContent>
      </Popover>

      <button
        onClick={() => promoteSubtask(st.id)}
        className="rounded p-0.5 text-muted-foreground opacity-0 transition-opacity hover:text-primary group-hover:opacity-100"
        aria-label={t("promoteToTask")}
        title={t("promoteToTask")}
      >
        <ArrowUpRight className="h-3.5 w-3.5" />
      </button>

      <button
        onClick={() => deleteSubtask(st.id)}
        className="rounded p-0.5 text-muted-foreground opacity-0 transition-opacity hover:text-destructive group-hover:opacity-100"
        aria-label={t("deleteSubtask")}
      >
        <Trash2 className="h-3.5 w-3.5" />
      </button>
    </li>
  )
}
