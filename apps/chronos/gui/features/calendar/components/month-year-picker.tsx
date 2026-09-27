import { useState } from "react"
import { format } from "date-fns"
import { ChevronDown, ChevronLeft, ChevronRight } from "lucide-react"
import { Popover, PopoverContent, PopoverTrigger } from "@/shared/ui/popover"
import { cn } from "@/shared/lib/utils"
import { useI18n } from "@/shared/lib/i18n"

export function MonthYearPicker({
  cursor,
  heading,
  onSelect,
}: {
  cursor: Date
  heading: string
  onSelect: (d: Date) => void
}) {
  const { t, dateLocale } = useI18n()
  const [open, setOpen] = useState(false)
  const [pickerYear, setPickerYear] = useState(cursor.getFullYear())
  const months = Array.from({ length: 12 }, (_, i) =>
    format(new Date(2000, i, 1), "LLL", { locale: dateLocale }),
  )

  return (
    <Popover
      open={open}
      onOpenChange={(o) => {
        setOpen(o)
        if (o) setPickerYear(cursor.getFullYear())
      }}
    >
      <PopoverTrigger asChild>
        <button
          className="group flex items-center gap-1.5 rounded-lg px-2 py-1 text-lg font-bold capitalize tracking-tight transition-colors hover:bg-accent"
          aria-label={t("pickMonthYear")}
        >
          {heading}
          <ChevronDown className="h-4 w-4 text-muted-foreground transition-transform group-data-[state=open]:rotate-180" />
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-64 p-3" align="start">
        <div className="mb-3 flex items-center justify-between">
          <button
            onClick={() => setPickerYear((y) => y - 1)}
            className="flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            aria-label={t("prevYear")}
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <span className="font-mono text-sm font-semibold">{pickerYear}</span>
          <button
            onClick={() => setPickerYear((y) => y + 1)}
            className="flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            aria-label={t("nextYear")}
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>

        <div className="grid grid-cols-3 gap-1.5">
          {months.map((name, i) => {
            const isCurrent =
              cursor.getFullYear() === pickerYear && cursor.getMonth() === i
            const isNow =
              new Date().getFullYear() === pickerYear && new Date().getMonth() === i
            return (
              <button
                key={name}
                onClick={() => {
                  onSelect(new Date(pickerYear, i, 1))
                  setOpen(false)
                }}
                className={cn(
                  "rounded-md px-2 py-1.5 text-sm transition-colors",
                  isCurrent
                    ? "bg-primary font-semibold text-primary-foreground shadow-[0_2px_10px_var(--glow)]"
                    : isNow
                      ? "font-semibold text-primary hover:bg-accent"
                      : "text-foreground hover:bg-accent",
                )}
              >
                {name}
              </button>
            )
          })}
        </div>
      </PopoverContent>
    </Popover>
  )
}
