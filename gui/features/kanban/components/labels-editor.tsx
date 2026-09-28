import { useState } from "react"
import { Tag, X } from "lucide-react"
import { useStore } from "@/shared/lib/store"
import { useShallow } from "zustand/react/shallow"
import { useI18n } from "@/shared/lib/i18n"
import { LABEL_COLORS, type Task } from "@/shared/lib/types"
import { cn } from "@/shared/lib/utils"
import { Input } from "@/shared/ui/input"
import { guard } from "@/shared/lib/errors"
import { Popover, PopoverContent, PopoverTrigger } from "@/shared/ui/popover"

export function LabelsEditor({ task }: { task: Task }) {
  const labels = useStore((s) => s.labels)
  const { setTaskLabels, createLabel } = useStore(
    useShallow((s) => ({
      setTaskLabels: s.setTaskLabels,
      createLabel: s.createLabel,
    }))
  )
  const { t } = useI18n()
  const [newName, setNewName] = useState("")
  const [newColor, setNewColor] = useState(LABEL_COLORS[0])

  const toggleLabel = (labelId: string) => {
    const has = task.labelIds.includes(labelId)
    const next = has
      ? task.labelIds.filter((id) => id !== labelId)
      : [...task.labelIds, labelId]
    setTaskLabels(task.id, next)
  }

  const activeLabels = labels.filter((l) => task.labelIds.includes(l.id))

  return (
    <div className="flex flex-col gap-1.5">
      <label className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
        {t("labels")}
      </label>
      <div className="flex flex-wrap items-center gap-1.5">
        {activeLabels.map((l) => (
          <span
            key={l.id}
            className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium"
            style={{ backgroundColor: `${l.color}22`, color: l.color }}
          >
            {l.name}
            <button onClick={() => toggleLabel(l.id)} aria-label={t("removeLabel")}>
              <X className="h-3 w-3" />
            </button>
          </span>
        ))}

        <Popover>
          <PopoverTrigger asChild>
            <button className="inline-flex items-center gap-1 rounded-full border border-dashed border-border px-2 py-0.5 text-[11px] text-muted-foreground transition-colors hover:border-foreground hover:text-foreground">
              <Tag className="h-3 w-3" />
              {t("label")}
            </button>
          </PopoverTrigger>
          <PopoverContent align="start" className="w-64">
            <div className="flex flex-col gap-1">
              {labels.map((l) => (
                <button
                  key={l.id}
                  onClick={() => toggleLabel(l.id)}
                  className="flex items-center gap-2 rounded-md px-2 py-1.5 text-sm transition-colors hover:bg-accent"
                >
                  <span
                    className="h-3 w-3 rounded-full"
                    style={{ backgroundColor: l.color }}
                  />
                  <span className="flex-1 text-left">{l.name}</span>
                  {task.labelIds.includes(l.id) && (
                    <span className="text-primary">✓</span>
                  )}
                </button>
              ))}
            </div>

            <div className="mt-2 border-t border-border pt-2">
              <div className="flex items-center gap-1.5 pb-2">
                {LABEL_COLORS.map((c) => (
                  <button
                    key={c}
                    onClick={() => setNewColor(c)}
                    className={cn(
                      "h-4 w-4 rounded-full border-2 transition-transform hover:scale-110",
                      newColor === c ? "border-foreground" : "border-transparent",
                    )}
                    style={{ backgroundColor: c }}
                    aria-label={`${t("color")} ${c}`}
                  />
                ))}
              </div>
              <Input
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing || e.keyCode === 229) return
                  if (e.key === "Enter" && newName.trim()) {
                    guard(async () => {
                      const id = await createLabel(newName.trim(), newColor)
                      setTaskLabels(task.id, [...task.labelIds, id])
                      setNewName("")
                    })
                  }
                }}
                placeholder={t("newLabel")}
                className="h-8"
              />
            </div>
          </PopoverContent>
        </Popover>
      </div>
    </div>
  )
}
