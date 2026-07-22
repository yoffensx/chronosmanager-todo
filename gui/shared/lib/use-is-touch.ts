import { useEffect, useState } from "react"

/**
 * Returns true on coarse-pointer (touch) devices.
 *
 * Used to split gesture ownership on cards: touch devices use the horizontal
 * swipe gesture (framer-motion), desktop uses drag-and-drop (dnd-kit with a
 * mouse). Having both bound to the same nested elements makes them fight over
 * a single touch, which broke swiping on iOS.
 */
export function useIsTouch() {
  const [isTouch, setIsTouch] = useState(false)

  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return
    const mq = window.matchMedia("(pointer: coarse)")
    setIsTouch(mq.matches)
    const handler = (e: MediaQueryListEvent) => setIsTouch(e.matches)
    mq.addEventListener("change", handler)
    return () => mq.removeEventListener("change", handler)
  }, [])

  return isTouch
}
