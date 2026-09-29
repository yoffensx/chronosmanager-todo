import { afterEach, beforeEach, expect, test, vi } from "vitest"
import { act, render } from "@testing-library/react"
import { useEffect } from "react"
import {
  PomodoroProvider,
  usePomodoro,
  usePomodoroRemaining,
} from "@/features/pomodoro/lib/pomodoro"
import { FOCUS_SECONDS } from "@/features/pomodoro/lib/pomodoro-utils"
import { useStore } from "@/shared/lib/store"
import type { Storage } from "@/shared/storage"

// Инвариант оптимизации: односекундные тики remaining меняют только внешний
// remaining-стор (подписан виджет таймера), но не значение контекста —
// потребители usePomodoro() не перерисовываются на каждый тик.

const updateTask = vi.fn<Storage["updateTask"]>(() => Promise.resolve())
const storageStub = {
  type: "test",
  updateTask: (...args: Parameters<Storage["updateTask"]>) => updateTask(...args),
  replaceAll: () => Promise.resolve(),
} as unknown as Storage

beforeEach(() => {
  updateTask.mockClear()
  useStore.setState({
    storage: storageStub,
    ready: true,
    boards: [],
    columns: [],
    tasks: [],
    labels: [],
    calendars: [],
    events: [],
    templates: [],
    activeTasks: [],
  })
})

afterEach(() => {
  vi.useRealTimers()
})

test("pomodoro: тики remaining не перерисовывают потребителей контекста", () => {
  vi.useFakeTimers()

  let contextRenders = 0
  let remainingValue = FOCUS_SECONDS

  function Starter() {
    const p = usePomodoro()
    useEffect(() => {
      p.start("t1")
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [])
    return null
  }
  function ContextProbe() {
    usePomodoro()
    contextRenders++
    return null
  }
  function RemainingReader() {
    remainingValue = usePomodoroRemaining()
    return null
  }

  render(
    <PomodoroProvider>
      <Starter />
      <ContextProbe />
      <RemainingReader />
    </PomodoroProvider>,
  )

  // Старт: один рендер от инициализации + один от смены состояния.
  expect(contextRenders).toBe(2)
  expect(remainingValue).toBe(FOCUS_SECONDS)

  act(() => {
    vi.advanceTimersByTime(5000)
  })

  // Пять тиков прошли — remaining обновился, контекст не дёргался.
  expect(remainingValue).toBe(FOCUS_SECONDS - 5)
  expect(contextRenders).toBe(2)
})

test("pomodoro: stop сбрасывает remaining в полную фокус-фазу", () => {
  vi.useFakeTimers()

  let remainingValue = FOCUS_SECONDS
  let pomodoroRef: ReturnType<typeof usePomodoro> | null = null

  function Controller() {
    const p = usePomodoro()
    pomodoroRef = p
    useEffect(() => {
      p.start("t1")
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [])
    return null
  }
  function RemainingReader() {
    remainingValue = usePomodoroRemaining()
    return null
  }

  render(
    <PomodoroProvider>
      <Controller />
      <RemainingReader />
    </PomodoroProvider>,
  )

  act(() => {
    vi.advanceTimersByTime(10000)
  })
  expect(remainingValue).toBe(FOCUS_SECONDS - 10)

  act(() => {
    pomodoroRef!.stop()
  })
  expect(remainingValue).toBe(FOCUS_SECONDS)
})
