"use client"

import { Pause, Play, SkipForward, Square, Timer } from "lucide-react"
import { usePomodoro, usePomodoroRemaining } from "@/features/pomodoro/lib/pomodoro"
import { formatClock, FOCUS_SECONDS, BREAK_SECONDS } from "@/features/pomodoro/lib/pomodoro-utils"
import { useStore } from "@/shared/lib/store"
import { useI18n } from "@/shared/lib/i18n"
import { cn } from "@/shared/lib/utils"

/** Floating Pomodoro timer, visible while a session is attached to a task. */
export function PomodoroWidget() {
  const pomodoro = usePomodoro()
  // Тики секунды подписаны только на виджет, контекст обновляется лишь
  // на старте/паузе/остановке/смене фазы.
  const remaining = usePomodoroRemaining()
  const { t } = useI18n()
  const task = useStore((s) => s.tasks.find((t) => t.id === pomodoro.taskId))

  if (!pomodoro.taskId) return null
  const total = pomodoro.phase === "focus" ? FOCUS_SECONDS : BREAK_SECONDS
  const progress = 1 - remaining / total

  return (
    <div
      className={cn(
        "animate-pop fixed bottom-4 right-4 z-50 w-72 overflow-hidden rounded-xl border bg-card shadow-2xl",
        pomodoro.phase === "focus" ? "border-primary/50" : "border-border",
      )}
      role="timer"
      aria-label={t("pomodoroTimer")}
    >
      {/* Progress bar */}
      <div className="h-1 w-full bg-accent">
        <div
          className={cn(
            "h-full transition-[width] duration-1000 ease-linear",
            pomodoro.phase === "focus" ? "bg-primary" : "bg-[#30a46c]",
          )}
          style={{ width: `${progress * 100}%` }}
        />
      </div>

      <div className="flex flex-col gap-2 p-3">
        <div className="flex items-center gap-2">
          <Timer
            className={cn(
              "h-4 w-4",
              pomodoro.phase === "focus" ? "text-primary" : "text-[#30a46c]",
            )}
          />
          <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
            {pomodoro.phase === "focus" ? t("focus") : t("break")}
            {pomodoro.completedSessions > 0 && ` · ${pomodoro.completedSessions}`}
          </span>
          <span className="ml-auto font-mono text-lg font-semibold tabular-nums">
            {formatClock(remaining)}
          </span>
        </div>

        {task && (
          <p className="truncate text-sm text-foreground" title={task.title}>
            {task.title}
          </p>
        )}

        <div className="flex items-center gap-1.5">
          {pomodoro.running ? (
            <button
              onClick={pomodoro.pause}
              className="press flex flex-1 items-center justify-center gap-1.5 rounded-md bg-accent px-2 py-1.5 text-xs font-medium hover:bg-accent/70"
            >
              <Pause className="h-3.5 w-3.5" />
              {t("pause")}
            </button>
          ) : (
            <button
              onClick={pomodoro.resume}
              className="press flex flex-1 items-center justify-center gap-1.5 rounded-md bg-primary px-2 py-1.5 text-xs font-medium text-primary-foreground hover:bg-primary/90"
            >
              <Play className="h-3.5 w-3.5" />
              {t("resume")}
            </button>
          )}
          <button
            onClick={pomodoro.skip}
            className="press rounded-md bg-accent p-1.5 hover:bg-accent/70"
            aria-label={t("skipPhase")}
            title={t("skipPhase")}
          >
            <SkipForward className="h-3.5 w-3.5" />
          </button>
          <button
            onClick={pomodoro.stop}
            className="press rounded-md bg-accent p-1.5 text-destructive hover:bg-destructive/10"
            aria-label={t("stopTimer")}
            title={t("stop")}
          >
            <Square className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    </div>
  )
}
