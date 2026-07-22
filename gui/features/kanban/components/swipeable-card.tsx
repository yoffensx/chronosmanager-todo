/**
 * SwipeableCard — wraps any content with a horizontal swipe gesture:
 *   Swipe RIGHT  →  complete / un-complete
 *   Swipe LEFT   →  archive
 *
 * The gesture is implemented manually on raw touch events (not framer's
 * `drag`), so nothing can intercept it. Cooperation with dnd-kit:
 *   - dnd-kit's TouchSensor starts a card drag only after a 250ms hold;
 *     it auto-cancels if the finger moves more than its tolerance first.
 *   - So: quick horizontal flick = swipe (dnd cancels itself),
 *     press-and-hold then move = drag between columns (we bail out here).
 * Desktop is untouched: no touch events fire, dnd-kit mouse drag works.
 */
import { memo, useRef } from "react"
import { useDndContext } from "@dnd-kit/core"
import { motion, useMotionValue, useTransform, animate } from "motion/react"
import { Archive, Check, Trash2 } from "lucide-react"
import { cn } from "@/shared/lib/utils"

const THRESHOLD = 80   // px to trigger action
const MAX_DRAG  = 120  // px maximum drag distance shown
const DECIDE_PX = 12   // px of movement needed to classify the gesture

interface Props {
  onSwipeRight: () => void
  onSwipeLeft: () => void
  completedAt: string | null
  /** Icon shown behind a left swipe: archive (default, on boards) or delete (Todo). */
  leftAction?: "archive" | "delete"
  children: React.ReactNode
}

export const SwipeableCard = memo(function SwipeableCard({
  onSwipeRight,
  onSwipeLeft,
  completedAt,
  leftAction = "archive",
  children,
}: Props) {
  const x = useMotionValue(0)

  // Gesture state for the current touch
  const start = useRef<{ x: number; y: number } | null>(null)
  // null = undecided, "swipe" = horizontal swipe, "other" = scroll / dnd drag
  const mode = useRef<null | "swipe" | "other">(null)

  const { active } = useDndContext()
  const dndActive = !!active

  // Background colour reveal
  const rightBg = useTransform(x, [0, THRESHOLD], ["oklch(0.4 0.12 142 / 0)", "oklch(0.4 0.12 142 / 1)"])
  const leftBg  = useTransform(x, [-THRESHOLD, 0], ["oklch(0.4 0.2 25 / 1)", "oklch(0.4 0.2 25 / 0)"])

  // Icon opacity
  const rightOpacity = useTransform(x, [20, THRESHOLD], [0, 1])
  const leftOpacity  = useTransform(x, [-THRESHOLD, -20], [1, 0])

  const settle = () => {
    const val = x.get()
    if (val > THRESHOLD) {
      animate(x, MAX_DRAG, { duration: 0.1 }).then(() => {
        onSwipeRight()
        animate(x, 0, { type: "spring", stiffness: 500, damping: 40 })
      })
    } else if (val < -THRESHOLD) {
      animate(x, -MAX_DRAG, { duration: 0.1 }).then(() => {
        onSwipeLeft()
        animate(x, 0, { type: "spring", stiffness: 500, damping: 40 })
      })
    } else {
      animate(x, 0, { type: "spring", stiffness: 500, damping: 40 })
    }
  }

  const onTouchStart = (e: React.TouchEvent) => {
    const t = e.touches[0]
    start.current = { x: t.clientX, y: t.clientY }
    mode.current = null
    x.stop()
  }

  const onTouchMove = (e: React.TouchEvent) => {
    if (!start.current || mode.current === "other") return

    // If dnd-kit took over (press-and-hold card drag), abort the swipe.
    if (dndActive) {
      mode.current = "other"
      if (x.get() !== 0) animate(x, 0, { duration: 0.15 })
      return
    }

    const t = e.touches[0]
    const dx = t.clientX - start.current.x
    const dy = t.clientY - start.current.y

    if (mode.current === null) {
      if (Math.abs(dx) >= DECIDE_PX && Math.abs(dx) > Math.abs(dy)) {
        mode.current = "swipe"
      } else if (Math.abs(dy) >= DECIDE_PX) {
        // Vertical intent — let the list scroll, don't swipe this touch.
        mode.current = "other"
        return
      } else {
        return // not enough movement to decide yet
      }
    }

    // Drive the card position; rubber-band past MAX_DRAG.
    const clamped = Math.max(-MAX_DRAG, Math.min(MAX_DRAG, dx))
    x.set(clamped)
  }

  const onTouchEnd = () => {
    if (mode.current === "swipe") settle()
    else if (x.get() !== 0) animate(x, 0, { type: "spring", stiffness: 500, damping: 40 })
    start.current = null
    mode.current = null
  }

  return (
    <div className="relative shrink-0 overflow-hidden rounded-xl">
      {/* Right hint (complete) */}
      <motion.div
        style={{ backgroundColor: rightBg, opacity: rightOpacity }}
        className="absolute inset-0 flex items-center px-5"
        aria-hidden
      >
        <Check
          className={cn(
            "h-5 w-5 text-white",
            completedAt && "rotate-45 opacity-60",
          )}
        />
      </motion.div>

      {/* Left hint (archive) */}
      <motion.div
        style={{ backgroundColor: leftBg, opacity: leftOpacity }}
        className="absolute inset-0 flex items-center justify-end px-5"
        aria-hidden
      >
        {leftAction === "delete" ? (
          <Trash2 className="h-5 w-5 text-white" />
        ) : (
          <Archive className="h-5 w-5 text-white" />
        )}
      </motion.div>

      {/* Card — manual swipe on touch; desktop passes through to dnd-kit. */}
      <motion.div
        style={{ x }}
        onTouchStart={onTouchStart}
        onTouchMove={onTouchMove}
        onTouchEnd={onTouchEnd}
        onTouchCancel={onTouchEnd}
        className="relative z-10 touch-pan-y select-none"
      >
        {children}
      </motion.div>
    </div>
  )
})
