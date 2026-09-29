/**
 * Императивные undo/redo-операции поверх стека истории (undo-history) и
 * стора. Используются диспетчером хоткеев (App), тостами (undo.tsx) и
 * командной палитрой. Без React: работает через useStore.getState().
 */
import { useStore } from "@/shared/lib/store"
import { guard } from "@/shared/lib/errors"
import { translate, type TranslationKey } from "@/shared/lib/i18n"
import { getStoredLocale } from "@/shared/lib/theme"
import {
  beginUndoBatch,
  endUndoBatch,
  peekUndo,
  popRedo,
  popUndo,
  type UndoDataSnapshot,
} from "@/shared/lib/undo-history"
import { commitIfChanged, snapshotOf, snapshotWithActiveTasks } from "@/shared/lib/store/undo-wrap"

function currentSnapshot(): UndoDataSnapshot {
  return snapshotOf(useStore.getState())
}

/** Восстановить снапшот в сторе и персистентном хранилище (replaceAll). */
function applySnapshot(snapshot: UndoDataSnapshot): void {
  const { storage } = useStore.getState()
  const restored = snapshotWithActiveTasks(snapshot)
  if (!storage) {
    // Хранилище ещё не готово (в тестах и до загрузки) — меняем только стор.
    useStore.setState(restored)
    return
  }
  const prev = currentSnapshot()
  useStore.setState(restored)
  guard(() => storage.replaceAll(snapshot), {
    rollback: () => useStore.setState(snapshotWithActiveTasks(prev)),
    message: translate("errSaveFailed", getStoredLocale()),
  })
}

/** Ctrl+Z: откатить последнее действие. false — история пуста. */
export function undoLatest(): boolean {
  const entry = popUndo(currentSnapshot())
  if (!entry) return false
  applySnapshot(entry.snapshot)
  return true
}

/** Ctrl+Shift+Z: вернуть последнее отменённое действие. */
export function redoLatest(): boolean {
  const entry = popRedo(currentSnapshot())
  if (!entry) return false
  applySnapshot(entry.snapshot)
  return true
}

/**
 * Откатить действия до момента, когда будет отменена запись `entryId`
 * (кнопка «Отменить» на тосте). Если запись уже исчезла из истории
 * (отменена раньше или вытеснена по глубине) — ничего не делает.
 */
export function undoUntilEntry(entryId: number): boolean {
  if (!peekUndo()) return false
  let did = false
  for (let guard_ = 0; guard_ < 64; guard_++) {
    const top = peekUndo()
    if (!top) break
    undoLatest()
    did = true
    if (top.id === entryId) return true
  }
  return did
}

/**
 * Групповое действие из UI (удалить N выбранных, очистить корзину): одна
 * запись undo на всю пачку, а не на каждый вызов действия стора.
 */
export function withUndoBatch<T>(labelKey: TranslationKey, fn: () => T): T {
  const before = currentSnapshot()
  beginUndoBatch()
  try {
    return fn()
  } finally {
    endUndoBatch()
    commitIfChanged(before, currentSnapshot(), labelKey)
  }
}

