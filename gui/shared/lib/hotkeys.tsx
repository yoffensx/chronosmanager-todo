import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react"
import type { TranslationKey } from "@/shared/lib/i18n"

/* ------------------------------------------------------------------ *
 * Настраиваемые горячие клавиши.
 *
 * Сопоставление идёт по физической клавише (KeyboardEvent.code), а не
 * по символу — поэтому хоткеи работают одинаково на любой раскладке
 * (в т.ч. русской). Привязки персистятся в localStorage.
 *
 * У действия может быть несколько привязок (Binding[]): например, redo
 * по умолчанию вешается и на Ctrl+Y, и на Ctrl+Shift+Z. Пустой список
 * = действие отключено.
 * ------------------------------------------------------------------ */

export type HotkeyAction =
  | "commandPalette"
  | "undo"
  | "redo"
  | "quickAdd"
  | "createToday"
  | "createBoard"
  | "toggleMenu"
  | "goBoard"
  | "goCalendar"
  | "goViews"
  | "deleteSelected"

export interface Binding {
  /** KeyboardEvent.code, напр. "KeyN", "KeyK", "Digit1". */
  code: string
  /** Ctrl (Windows/Linux) или ⌘ (macOS). */
  mod?: boolean
  shift?: boolean
  alt?: boolean
}

interface ActionMeta {
  id: HotkeyAction
  /** Ключ перевода метки действия. */
  labelKey: TranslationKey
  /** Хоткей срабатывает даже когда фокус в поле ввода. */
  allowWhileTyping?: boolean
  default: Binding[]
}

/** Порядок = порядок отображения в настройках. */
export const HOTKEY_ACTIONS: ActionMeta[] = [
  {
    id: "commandPalette",
    labelKey: "hkCommandPalette",
    allowWhileTyping: true,
    default: [{ code: "KeyK", mod: true }],
  },
  {
    // Undo/redo обрабатываются в App-диспетчере (undo-actions). В полях ввода
    // не срабатывают — там остаётся нативная отмена текста.
    id: "undo",
    labelKey: "hkUndo",
    default: [{ code: "KeyZ", mod: true }],
  },
  {
    id: "redo",
    labelKey: "hkRedo",
    default: [
      { code: "KeyY", mod: true },
      { code: "KeyZ", mod: true, shift: true },
    ],
  },
  {
    id: "quickAdd",
    labelKey: "hkQuickAdd",
    default: [{ code: "KeyN" }],
  },
  {
    id: "createToday",
    labelKey: "hkCreateToday",
    default: [{ code: "KeyT" }],
  },
  {
    id: "createBoard",
    labelKey: "hkCreateBoard",
    default: [{ code: "KeyB", shift: true }],
  },
  {
    id: "toggleMenu",
    labelKey: "hkToggleMenu",
    default: [{ code: "KeyM" }],
  },
  {
    id: "goBoard",
    labelKey: "hkGoBoard",
    default: [{ code: "KeyG" }],
  },
  {
    id: "goCalendar",
    labelKey: "hkGoCalendar",
    default: [{ code: "KeyC" }],
  },
  {
    id: "goViews",
    labelKey: "hkGoViews",
    default: [{ code: "KeyV" }],
  },
  {
    // Работает при активном мультивыделении карточек (доска): D удаляет
    // выбранные. Обрабатывается в Board, не в App-диспетчере.
    id: "deleteSelected",
    labelKey: "hkDeleteSelected",
    default: [{ code: "KeyD" }],
  },
]

const DEFAULTS = Object.fromEntries(
  HOTKEY_ACTIONS.map((a) => [a.id, a.default]),
) as Record<HotkeyAction, Binding[]>

const KEY = "chronosmanager:hotkeys"

const IS_MAC =
  typeof navigator !== "undefined" && /mac|iphone|ipad/i.test(navigator.platform || navigator.userAgent)

/** Человекочитаемая метка одной клавиши из KeyboardEvent.code. */
function keyLabel(code: string): string {
  if (code.startsWith("Key")) return code.slice(3)
  if (code.startsWith("Digit")) return code.slice(5)
  if (code.startsWith("Numpad")) return "Num " + code.slice(6)
  const named: Record<string, string> = {
    Space: "Space",
    Enter: "Enter",
    Escape: "Esc",
    Backslash: "\\",
    Slash: "/",
    Period: ".",
    Comma: ",",
    Semicolon: ";",
    Quote: "'",
    BracketLeft: "[",
    BracketRight: "]",
    Minus: "-",
    Equal: "=",
    Backquote: "`",
  }
  return named[code] ?? code
}

/** "⌘K", "Ctrl+K", "⇧B" — компактная запись привязки. */
export function formatBinding(b: Binding): string {
  const parts: string[] = []
  if (b.mod) parts.push(IS_MAC ? "⌘" : "Ctrl")
  if (b.shift) parts.push(IS_MAC ? "⇧" : "Shift")
  if (b.alt) parts.push(IS_MAC ? "⌥" : "Alt")
  parts.push(keyLabel(b.code))
  return parts.join(IS_MAC ? " " : "+")
}

/** Строит привязку из события клавиатуры (для записи в настройках). */
export function bindingFromEvent(e: KeyboardEvent): Binding | null {
  // Игнорируем нажатие только модификатора.
  if (["Control", "Meta", "Shift", "Alt"].includes(e.key)) return null
  return {
    code: e.code,
    mod: e.ctrlKey || e.metaKey || undefined,
    shift: e.shiftKey || undefined,
    alt: e.altKey || undefined,
  }
}

function bindingMatches(b: Binding, e: KeyboardEvent): boolean {
  const mod = e.ctrlKey || e.metaKey
  return (
    e.code === b.code &&
    mod === !!b.mod &&
    e.shiftKey === !!b.shift &&
    e.altKey === !!b.alt
  )
}

function sameBinding(a: Binding, b: Binding): boolean {
  return (
    a.code === b.code &&
    !!a.mod === !!b.mod &&
    !!a.shift === !!b.shift &&
    !!a.alt === !!b.alt
  )
}

function isBindingArray(value: unknown): value is Binding[] {
  return (
    Array.isArray(value) &&
    value.every((v) => v !== null && typeof v === "object" && typeof (v as Binding).code === "string")
  )
}

/**
 * Читает привязки из localStorage. Понимает оба формата: старый
 * `{ action: Binding }` (до появления альтернативных комбинаций) и текущий
 * `{ action: Binding[] }`; отсутствующие/битые ключи замещаются дефолтами.
 */
export function loadBindings(): Record<HotkeyAction, Binding[]> {
  const base = { ...DEFAULTS }
  if (typeof localStorage === "undefined") return base
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return base
    const saved = JSON.parse(raw) as Record<string, unknown>
    for (const action of Object.keys(DEFAULTS) as HotkeyAction[]) {
      const value = saved[action]
      if (isBindingArray(value)) base[action] = value
      else if (value !== null && typeof value === "object" && typeof (value as Binding).code === "string") {
        // Миграция старого формата «одна привязка на действие».
        base[action] = [value as Binding]
      }
    }
    return base
  } catch {
    return base
  }
}

/** true, если событие исходит из текстового поля (тогда обычные хоткеи молчат). */
export function isTypingTarget(e: KeyboardEvent): boolean {
  const el = e.target as HTMLElement | null
  if (!el) return false
  return (
    el.tagName === "INPUT" ||
    el.tagName === "TEXTAREA" ||
    el.tagName === "SELECT" ||
    el.isContentEditable
  )
}

/** Чистый диспетчер: действие по событию с учётом правила «не мешать вводу». */
export function matchAction(
  bindings: Record<HotkeyAction, Binding[]>,
  e: KeyboardEvent,
): HotkeyAction | null {
  const typing = isTypingTarget(e)
  for (const { id, allowWhileTyping } of HOTKEY_ACTIONS) {
    if (typing && !allowWhileTyping) continue
    if ((bindings[id] ?? []).some((b) => bindingMatches(b, e))) return id
  }
  return null
}

/**
 * Действия, у которых есть привязка, совпадающая с указанной (для подсветки
 * конфликтов). Само действие `id` исключается — дубликаты внутри одного
 * действия конфликтом не считаются.
 */
export function findConflicts(
  bindings: Record<HotkeyAction, Binding[]>,
  id: HotkeyAction,
  binding: Binding,
): HotkeyAction[] {
  return (Object.keys(bindings) as HotkeyAction[]).filter((other) =>
    other !== id && (bindings[other] ?? []).some((b) => sameBinding(b, binding)),
  )
}

export type BindingMap = Record<HotkeyAction, Binding[]>

interface HotkeysContextValue {
  bindings: BindingMap
  /** Заменить привязку в слоте index. */
  setBinding: (id: HotkeyAction, binding: Binding, index: number) => void
  /** Добавить альтернативную привязку в конец списка. */
  addBinding: (id: HotkeyAction, binding: Binding) => void
  /** Удалить привязку (список может стать пустым — действие отключено). */
  removeBinding: (id: HotkeyAction, index: number) => void
  resetOne: (id: HotkeyAction) => void
  resetAll: () => void
  /** Возвращает id действия, совпавшего с событием, либо null. */
  match: (e: KeyboardEvent) => HotkeyAction | null
  /** Действия, чья привязка совпадает с указанной (для подсветки конфликтов). */
  conflicts: (id: HotkeyAction, binding: Binding) => HotkeyAction[]
}

const HotkeysContext = createContext<HotkeysContextValue | null>(null)

export function HotkeysProvider({ children }: { children: ReactNode }) {
  const [bindings, setBindings] = useState<BindingMap>(loadBindings)

  useEffect(() => {
    try {
      localStorage.setItem(KEY, JSON.stringify(bindings))
    } catch {
      /* ignore */
    }
  }, [bindings])

  const value = useMemo<HotkeysContextValue>(
    () => ({
      bindings,
      setBinding: (id, binding, index) =>
        setBindings((prev) => ({
          ...prev,
          [id]: (prev[id] ?? []).map((b, i) => (i === index ? binding : b)),
        })),
      addBinding: (id, binding) =>
        setBindings((prev) => ({ ...prev, [id]: [...(prev[id] ?? []), binding] })),
      removeBinding: (id, index) =>
        setBindings((prev) => ({
          ...prev,
          [id]: (prev[id] ?? []).filter((_, i) => i !== index),
        })),
      resetOne: (id) => setBindings((prev) => ({ ...prev, [id]: DEFAULTS[id] })),
      resetAll: () => setBindings({ ...DEFAULTS }),
      match: (e) => matchAction(bindings, e),
      conflicts: (id, binding) => findConflicts(bindings, id, binding),
    }),
    [bindings],
  )

  return <HotkeysContext.Provider value={value}>{children}</HotkeysContext.Provider>
}

// Read-only fallback used when no provider is mounted yet (e.g. a transient
// HMR state where the entry module is momentarily stale). It never throws, so
// the whole app can't be taken down by a missing context during dev reloads.
function buildFallback(): HotkeysContextValue {
  const bindings = loadBindings()
  return {
    bindings,
    setBinding: () => {},
    addBinding: () => {},
    removeBinding: () => {},
    resetOne: () => {},
    resetAll: () => {},
    match: (e) => matchAction(bindings, e),
    conflicts: () => [],
  }
}

export function useHotkeys(): HotkeysContextValue {
  const ctx = useContext(HotkeysContext)
  return ctx ?? buildFallback()
}
