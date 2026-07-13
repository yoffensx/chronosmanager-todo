import { useParams } from "react-router-dom"
import { LayoutGrid } from "lucide-react"
import { useStore } from "@/lib/store"
import { useI18n } from "@/lib/i18n"
import { Board } from "@/components/kanban/board"

export function BoardPage() {
  const { boardId } = useParams()
  const { boards } = useStore()
  const { t } = useI18n()

  const sorted = [...boards].sort((a, b) => a.position - b.position)
  const board = boardId ? boards.find((b) => b.id === boardId) : sorted[0]

  if (!board) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 text-muted-foreground">
        <LayoutGrid className="h-10 w-10 opacity-40" />
        <p className="text-sm">{t("noBoardsHint")}</p>
      </div>
    )
  }

  return <Board key={board.id} board={board} />
}
