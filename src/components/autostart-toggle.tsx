"use client"

import { useEffect, useState } from "react"
import { Rocket } from "lucide-react"
import { isTauri } from "@/lib/storage"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"

/**
 * Autostart toggle — only rendered inside the Tauri desktop app.
 * Uses the autostart plugin's dynamic import so the web build never loads it.
 */
export function AutostartToggle() {
  const [enabled, setEnabled] = useState<boolean | null>(null)

  useEffect(() => {
    if (!isTauri()) return
    import("@tauri-apps/plugin-autostart")
      .then((m) => m.isEnabled())
      .then(setEnabled)
      .catch(() => setEnabled(null))
  }, [])

  if (!isTauri() || enabled === null) return null

  const toggle = async () => {
    const m = await import("@tauri-apps/plugin-autostart")
    if (enabled) {
      await m.disable()
      setEnabled(false)
    } else {
      await m.enable()
      setEnabled(true)
    }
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
