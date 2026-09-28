import { useEffect, useState } from "react"
import ReactMarkdown from "react-markdown"
import remarkGfm from "remark-gfm"
import { Pencil } from "lucide-react"
import { useI18n } from "@/shared/lib/i18n"
import { cn } from "@/shared/lib/utils"
import { Textarea } from "@/shared/ui/input"
import { Button } from "@/shared/ui/button"

/**
 * Task description with Markdown rendering.
 * View mode renders Markdown; clicking (or the edit button) switches to a textarea.
 */
export function MarkdownDescription({
  value,
  onCommit,
}: {
  value: string
  onCommit: (value: string) => void
}) {
  const { t } = useI18n()
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(value)

  useEffect(() => {
    setDraft(value)
  }, [value])

  const commit = () => {
    setEditing(false)
    if (draft !== value) onCommit(draft)
  }

  if (editing) {
    return (
      <div className="flex flex-col gap-1.5">
        <Textarea
          autoFocus
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              setDraft(value)
              setEditing(false)
            }
          }}
          rows={6}
          placeholder={t("mdPlaceholder")}
          className="font-mono text-sm"
        />
        <span className="text-[11px] text-muted-foreground">
          {t("mdHint")}
        </span>
      </div>
    )
  }

  if (!value.trim()) {
    return (
      <button
        onClick={() => setEditing(true)}
        className="rounded-md border border-dashed border-border px-3 py-2 text-left text-sm text-muted-foreground transition-colors hover:border-foreground hover:text-foreground"
      >
        {t("mdEmpty")}
      </button>
    )
  }

  return (
    <div className="group relative">
      <div
        onClick={() => setEditing(true)}
        className={cn(
          "markdown-body cursor-text rounded-md px-1 py-0.5 text-sm leading-relaxed transition-colors hover:bg-accent/40",
        )}
      >
        <ReactMarkdown
          remarkPlugins={[remarkGfm]}
          components={{
            a: ({ href, children }) => (
              <a
                href={href}
                target="_blank"
                rel="noopener noreferrer"
                onClick={(e) => e.stopPropagation()}
                className="text-primary underline underline-offset-2 hover:opacity-80"
              >
                {children}
              </a>
            ),
          }}
        >
          {value}
        </ReactMarkdown>
      </div>
      <Button
        variant="ghost"
        size="icon-sm"
        onClick={() => setEditing(true)}
        className="absolute right-0 top-0 opacity-0 transition-opacity group-hover:opacity-100"
        aria-label={t("editDescription")}
      >
        <Pencil className="h-3.5 w-3.5" />
      </Button>
    </div>
  )
}
