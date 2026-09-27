"use client"

import { useEffect, useState } from "react"
import { Rocket } from "lucide-react"
import { isTauri } from "@/shared/storage"
import { Button } from "@/shared/ui/button"
import { Checkbox } from "@/shared/ui/checkbox"
import { guard } from "@/shared/lib/errors"

function isElectron(): boolean {
  return typeof window !== "undefined" && typeof window.electronAPI !== "undefined"
}

/**
 * Autostart toggle — only rendered inside the Tauri/Electron desktop app.
 */
export function AutostartToggle() {
  const [enabled, setEnabled] = useState<boolean | null>(null)

  useEffect(() => {
    if (isElectron()) {
      window.electronAPI?.getAutostart().then(setEnabled).catch(() => setEnabled(null))
      return
    }
    if (!isTauri()) return
    import("@tauri-apps/plugin-autostart")
      .then((m) => m.isEnabled())
      .then(setEnabled)
      .catch(() => setEnabled(null))
  }, [])

  if ((!isTauri() && !isElectron()) || enabled === null) return null

  const toggle = () => {
    guard(async () => {
      if (isElectron()) {
        const next = !enabled
        const success = await window.electronAPI?.setAutostart(next)
        if (success) setEnabled(next)
        return
      }
      const m = await import("@tauri-apps/plugin-autostart")
      if (enabled) {
        await m.disable()
        setEnabled(false)
      } else {
        await m.enable()
        setEnabled(true)
      }
    })
  }

  return (
    <Button
      variant="ghost"
      size="sm"
      onClick={toggle}
      className="w-full justify-start text-muted-foreground hover:text-foreground"
    >
      <Rocket className="h-4 w-4" />
      Автозапуск
      <Checkbox checked={enabled} className="pointer-events-none ml-auto" />
    </Button>
  )
}
