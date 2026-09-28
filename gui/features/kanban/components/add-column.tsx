import { useState } from "react"
import { Plus } from "lucide-react"
import { useI18n } from "@/shared/lib/i18n"
import { Button } from "@/shared/ui/button"

export function AddColumn({
  adding,
  setAdding,
  onAdd,
}: {
  adding: boolean
  setAdding: (v: boolean) => void
  onAdd: (name: string) => void
}) {
  const { t } = useI18n()
  const [name, setName] = useState("")

  if (!adding) {
    return (
      <Button
        variant="ghost"
        onClick={() => setAdding(true)}
        className="w-72 shrink-0 justify-start border border-dashed border-border text-muted-foreground hover:text-foreground"
      >
        <Plus className="h-4 w-4" />
        {t("addColumn")}
      </Button>
    )
  }

  const commit = () => {
    if (name.trim()) onAdd(name.trim())
    setName("")
    setAdding(false)
  }

  return (
    <div className="w-72 shrink-0 rounded-lg border border-border bg-card p-2">
      <input
        autoFocus
        value={name}
        onChange={(e) => setName(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing || e.keyCode === 229) return
          if (e.key === "Enter") commit()
          if (e.key === "Escape") {
            setName("")
            setAdding(false)
          }
        }}
        placeholder={t("columnNamePlaceholder")}
        className="w-full bg-transparent px-1 py-1 text-sm outline-none placeholder:text-muted-foreground"
      />
    </div>
  )
}
