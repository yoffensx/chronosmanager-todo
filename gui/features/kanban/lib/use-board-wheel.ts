import { useEffect, type RefObject } from "react"

/**
 * Translate a vertical mouse-wheel into horizontal board scrolling — but
 * only when the pointer is NOT over a column. While hovering a column, the
 * wheel belongs entirely to that column's own vertical scroll.
 */
export function useBoardWheelScroll(ref: RefObject<HTMLDivElement | null>): void {
  useEffect(() => {
    const container = ref.current
    if (!container) return

    const onWheel = (e: WheelEvent) => {
      // Respect intentional horizontal gestures (trackpads / shift+wheel).
      if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) return

      // While the pointer is over a column body, leave the wheel to that
      // column — never scroll the board horizontally.
      let el = e.target as HTMLElement | null
      while (el && el !== container) {
        if (el.hasAttribute("data-column-body")) return
        el = el.parentElement
      }

      // Elsewhere on the board (gaps, empty space), a vertical wheel scrolls
      // the board horizontally.
      if (container.scrollWidth > container.clientWidth) {
        container.scrollLeft += e.deltaY
        e.preventDefault()
      }
    }

    container.addEventListener("wheel", onWheel, { passive: false })
    return () => container.removeEventListener("wheel", onWheel)
  }, [ref])
}
