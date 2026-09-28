"use client"

import { useRef, useState } from "react"
import { Download, Upload } from "lucide-react"
import { format } from "date-fns"
import { useStore } from "@/shared/lib/store"
import { useI18n } from "@/shared/lib/i18n"
import { Button } from "@/shared/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/shared/ui/dialog"

/**
 * Sidebar controls for JSON backup: export downloads a file,
 * import asks for confirmation (it replaces ALL data), then reads a file.
 */
export function BackupControls() {
  const exportData = useStore((s) => s.exportData)
  const importData = useStore((s) => s.importData)
  const { t } = useI18n()
  const fileRef = useRef<HTMLInputElement>(null)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const handleExport = () => {
    const json = exportData()
    const blob = new Blob([json], { type: "application/json" })
    const url = URL.createObjectURL(blob)
    const a = document.createElement("a")
    a.href = url
    a.download = `chronosmanager-backup-${format(new Date(), "dd.MM.yyyy-HH-mm")}.json`
    a.click()
    URL.revokeObjectURL(url)
  }

  const handleFile = async (file: File) => {
    setError(null)
    try {
      const text = await file.text()
      await importData(text)
      setConfirmOpen(false)
    } catch (e) {
      setError(e instanceof Error ? e.message : t("importFailed"))
    }
  }

  return (
    <>
      <div className="flex gap-1">
        <Button
          variant="ghost"
          size="sm"
          onClick={handleExport}
          className="flex-1 justify-start text-muted-foreground hover:text-foreground"
        >
          <Download className="h-4 w-4" />
          {t("exportBackup")}
        </Button>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => setConfirmOpen(true)}
          className="flex-1 justify-start text-muted-foreground hover:text-foreground"
        >
          <Upload className="h-4 w-4" />
          {t("importBackup")}
        </Button>
      </div>

      <input
        ref={fileRef}
        type="file"
        accept="application/json,.json"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0]
          if (file) handleFile(file)
          e.target.value = ""
        }}
      />

      <Dialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>{t("importDataTitle")}</DialogTitle>
            <DialogDescription>
              {t("importDataDesc")}
            </DialogDescription>
          </DialogHeader>
          {error && (
            <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button variant="ghost" onClick={() => setConfirmOpen(false)}>
              {t("cancel")}
            </Button>
            <Button onClick={() => fileRef.current?.click()}>{t("chooseFile")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
