// Кастомные кнопки окна для безрамочного Tauri-окна (decorations: false)
// на Windows: свернуть / развернуть / закрыть. В браузере и вне Windows
// не рендерятся. Закрытие вызывает window.close() — дальше его перехватывает
// Rust-хендлер (setup.rs: CloseRequested → скрыть в трей), как и системный
// крестик. Шапки страниц помечены data-tauri-drag-region — это зоны
// перетаскивания окна; под кнопки в шапках резервируется место классом
// tauri-windows-shell на <html> (см. index.css).
import { useEffect, useState } from "react"
import { getCurrentWindow } from "@tauri-apps/api/window"
import { Minus, Square, Copy, X } from "lucide-react"
import { isTauri } from "@/shared/storage"

const isWindowsShell =
  typeof navigator !== "undefined" && /Windows/i.test(navigator.userAgent)

export function WindowControls() {
  const [maximized, setMaximized] = useState(false)
  const active = isTauri() && isWindowsShell

  useEffect(() => {
    if (!active) return
    document.documentElement.classList.add("tauri-windows-shell")
    return () => document.documentElement.classList.remove("tauri-windows-shell")
  }, [active])

  useEffect(() => {
    if (!active) return
    const win = getCurrentWindow()
    let unlisten: (() => void) | undefined
    let disposed = false
    const sync = () => {
      win
        .isMaximized()
        .then((v) => {
          if (!disposed) setMaximized(v)
        })
        .catch(() => {})
    }
    sync()
    win
      .onResized(sync)
      .then((fn) => {
        if (disposed) fn()
        else unlisten = fn
      })
      .catch(() => {})
    return () => {
      disposed = true
      unlisten?.()
    }
  }, [active])

  if (!active) return null

  const btn =
    "flex h-11 w-11 items-center justify-center text-muted-foreground transition-colors hover:bg-muted/40 hover:text-foreground"

  return (
    <div data-window-controls className="fixed right-0 top-0 z-[80] flex">
      <button aria-label="Свернуть" title="Свернуть" className={btn} onClick={() => void getCurrentWindow().minimize()}>
        <Minus className="h-4 w-4" />
      </button>
      <button
        aria-label={maximized ? "Восстановить" : "Развернуть"}
        title={maximized ? "Восстановить" : "Развернуть"}
        className={btn}
        onClick={() => void getCurrentWindow().toggleMaximize()}
      >
        {maximized ? <Copy className="h-3.5 w-3.5" /> : <Square className="h-3 w-3" />}
      </button>
      <button
        aria-label="Закрыть"
        title="Закрыть"
        className={btn + " hover:bg-destructive/80 hover:text-destructive-foreground"}
        onClick={() => void getCurrentWindow().close()}
      >
        <X className="h-4 w-4" />
      </button>
    </div>
  )
}
