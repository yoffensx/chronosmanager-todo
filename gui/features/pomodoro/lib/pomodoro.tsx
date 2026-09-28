"use client"

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react"
import { useStore } from "@/shared/lib/store"
import { notify } from "@/shared/lib/notifications"
import { translate } from "@/shared/lib/i18n"
import { getStoredLocale } from "@/shared/lib/theme"
import { FOCUS_SECONDS, BREAK_SECONDS, type PomodoroPhase } from "@/features/pomodoro/lib/pomodoro-utils"

interface PomodoroState {
  /** Task the timer is attached to (null — no active session). */
  taskId: string | null
  phase: PomodoroPhase
  /** Seconds left in the current phase. */
  remaining: number
  running: boolean
  /** Completed focus sessions in a row. */
  completedSessions: number
}

interface PomodoroContextValue extends PomodoroState {
  start: (taskId: string) => void
  pause: () => void
  resume: () => void
  stop: () => void
  /** Skip the current phase (e.g. end the break early). */
  skip: () => void
}

const PomodoroContext = createContext<PomodoroContextValue | null>(null)

export function PomodoroProvider({ children }: { children: React.ReactNode }) {
  const addFocusTime = useStore((s) => s.addFocusTime)
  const [state, setState] = useState<PomodoroState>({
    taskId: null,
    phase: "focus",
    remaining: FOCUS_SECONDS,
    running: false,
    completedSessions: 0,
  })
  // Seconds of focus not yet flushed into the store.
  const unsavedFocus = useRef(0)

  const flushFocus = useCallback(
    (taskId: string | null) => {
      if (taskId && unsavedFocus.current > 0) {
        addFocusTime(taskId, unsavedFocus.current)
        unsavedFocus.current = 0
      }
    },
    [addFocusTime],
  )

  useEffect(() => {
    if (!state.running) return
    const interval = setInterval(() => {
      setState((prev) => {
        if (!prev.running) return prev
        if (prev.phase === "focus") unsavedFocus.current += 1

        if (prev.remaining > 1) return { ...prev, remaining: prev.remaining - 1 }

        // Phase finished
        if (prev.phase === "focus") {
          const loc = getStoredLocale()
          notify(translate("pomodoroDoneTitle", loc), translate("pomodoroDoneBody", loc))
          return {
            ...prev,
            phase: "break",
            remaining: BREAK_SECONDS,
            completedSessions: prev.completedSessions + 1,
          }
        }
        const loc = getStoredLocale()
        notify(translate("breakDoneTitle", loc), translate("breakDoneBody", loc))
        return { ...prev, phase: "focus", remaining: FOCUS_SECONDS }
      })
    }, 1000)
    return () => clearInterval(interval)
  }, [state.running])

  // Flush accumulated focus seconds every 15s and on stop.
  useEffect(() => {
    if (!state.running || state.phase !== "focus") return
    const interval = setInterval(() => flushFocus(state.taskId), 15000)
    return () => clearInterval(interval)
  }, [state.running, state.phase, state.taskId, flushFocus])

  const value = useMemo<PomodoroContextValue>(
    () => ({
      ...state,
      start: (taskId) => {
        flushFocus(state.taskId)
        setState({
          taskId,
          phase: "focus",
          remaining: FOCUS_SECONDS,
          running: true,
          completedSessions: 0,
        })
      },
      pause: () => {
        flushFocus(state.taskId)
        setState((prev) => ({ ...prev, running: false }))
      },
      resume: () => setState((prev) => ({ ...prev, running: true })),
      stop: () => {
        flushFocus(state.taskId)
        setState({
          taskId: null,
          phase: "focus",
          remaining: FOCUS_SECONDS,
          running: false,
          completedSessions: 0,
        })
      },
      skip: () => {
        flushFocus(state.taskId)
        setState((prev) =>
          prev.phase === "focus"
            ? {
                ...prev,
                phase: "break",
                remaining: BREAK_SECONDS,
                completedSessions: prev.completedSessions + 1,
              }
            : { ...prev, phase: "focus", remaining: FOCUS_SECONDS },
        )
      },
    }),
    [state, flushFocus],
  )

  return <PomodoroContext.Provider value={value}>{children}</PomodoroContext.Provider>
}

export function usePomodoro() {
  const ctx = useContext(PomodoroContext)
  if (!ctx) throw new Error("usePomodoro must be used within PomodoroProvider")
  return ctx
}
