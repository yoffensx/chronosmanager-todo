import {
  createContext,
  useCallback,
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
 * ------------------------------------------------------------------ */

export type HotkeyAction =
  | "commandPalette"
  | "quickAdd"
  | "createToday"
  | "createBoard"
  | "toggleMenu"
  | "goBoard"
  | "goCalendar"
  | "goViews"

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
  default: Binding
}

/** Порядок = порядок отображения в настройках. */
export const HOTKEY_ACTIONS: ActionMeta[] = [
  {
    id: "commandPalette",
    labelKey: "hkCommandPalette",
    allowWhileTyping: true,
    default: { code: "KeyK", mod: true },
  },
  {
    id: "quickAdd",
    labelKey: "hkQuickAdd",
    default: { code: "KeyN" },
  },
  {
    id: "createToday",
    labelKey: "hkCreateToday",
    default: { code: "KeyT" },
  },
  {
    id: "createBoard",
    labelKey: "hkCreateBoard",
    default: { code: "KeyB", shift: true },
  },
  {
    id: "toggleMenu",
    labelKey: "hkToggleMenu",
    default: { code: "KeyM" },
  },
  {
    id: "goBoard",
    labelKey: "hkGoBoard",
    default: { code: "KeyG" },
  },
  {
    id: "goCalendar",
    labelKey: "hkGoCalendar",
    default: { code: "KeyC" },
  },
  {
    id: "goViews",
    labelKey: "hkGoViews",
    default: { code: "KeyV" },
  },
]

const DEFAULTS = Object.fromEntries(
  HOTKEY_ACTIONS.map((a) => [a.id, a.default]),
) as Record<HotkeyAction, Binding>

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

function loadBindings(): Record<HotkeyAction, Binding> {
  if (typeof localStorage === "undefined") return { ...DEFAULTS }
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return { ...DEFAULTS }
    const saved = JSON.parse(raw) as Partial<Record<HotkeyAction, Binding>>
    return { ...DEFAULTS, ...saved }
  } catch {
    return { ...DEFAULTS }
  }
}

interface HotkeysContextValue {
  bindings: Record<HotkeyAction, Binding>
  setBinding: (id: HotkeyAction, binding: Binding) => void
  resetOne: (id: HotkeyAction) => void
  resetAll: () => void
  /** Возвращает id действия, совпавшего с событием, либо null. */
  match: (e: KeyboardEvent) => HotkeyAction | null
  /** Действия, чья привязка совпадает с указанной (для подсветки конфликтов). */
  conflicts: (id: HotkeyAction, binding: Binding) => HotkeyAction[]
}

const HotkeysContext = createContext<HotkeysContextValue | null>(null)

const ALLOW_TYPING = new Set(
  HOTKEY_ACTIONS.filter((a) => a.allowWhileTyping).map((a) => a.id),
)

export function HotkeysProvider({ children }: { children: ReactNode }) {
  const [bindings, setBindings] = useState<Record<HotkeyAction, Binding>>(loadBindings)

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
      setBinding: (id, binding) => setBindings((p) => ({ ...p, [id]: binding })),
      resetOne: (id) => setBindings((p) => ({ ...p, [id]: DEFAULTS[id] })),
      resetAll: () => setBindings({ ...DEFAULTS }),
      match: (e) => {
        const typing = isTypingTarget(e)
        for (const action of HOTKEY_ACTIONS) {
          if (typing && !ALLOW_TYPING.has(action.id)) continue
          if (bindingMatches(bindings[action.id], e)) return action.id
        }
        return null
      },
      conflicts: (id, binding) =>
        (Object.keys(bindings) as HotkeyAction[]).filter(
          (other) =>
            other !== id &&
            bindings[other].code === binding.code &&
            !!bindings[other].mod === !!binding.mod &&
            !!bindings[other].shift === !!binding.shift &&
            !!bindings[other].alt === !!binding.alt,
        ),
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
    resetOne: () => {},
    resetAll: () => {},
    match: (e) => {
      for (const { id } of HOTKEY_ACTIONS) {
        const b = bindings[id]
        if (!b) continue
        if (isTypingTarget(e) && !ALLOW_TYPING.has(id)) continue
        if (bindingMatches(b, e)) return id
      }
      return null
    },
    conflicts: () => [],
  }
}

export function useHotkeys(): HotkeysContextValue {
  const ctx = useContext(HotkeysContext)
  return ctx ?? buildFallback()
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
