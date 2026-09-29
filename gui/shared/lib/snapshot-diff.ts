/**
 * Дедупликация полного снапшота (страховочный полл и realtime): сравнение
 * fingerprint'ов вместо JSON.stringify целых таблиц.
 *
 * Почему так: JSON.stringify всех задач/досок/колонок/меток на каждый тик
 * полла и каждое realtime-событие строил multi-мегабайтные строки на
 * UI-потоке. Здесь каждый элемент один раз хешируется FNV-1a и кэшируется по
 * ссылке объекта (стор заменяет массивы и элементы иммутабельно, поэтому
 * неизменённые задачи не перехешируются никогда), а fingerprint массива
 * кэшируется по ссылке массива: в стационаре сравнение — O(1) на таблицу.
 * Свежий снапшот из storage.load() всегда собирается заново — его элементы
 * хешируются по одному, без склейки гигантских строк.
 */

function fnv1a(str: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return h >>> 0
}

const itemHashCache = new WeakMap<object, number>()
const arrayHashCache = new WeakMap<object, number>()

function itemHash(item: unknown): number {
  const obj = item as object
  let h = itemHashCache.get(obj)
  if (h === undefined) {
    h = fnv1a(JSON.stringify(item) ?? "")
    itemHashCache.set(obj, h)
  }
  return h
}

function arrayFingerprint(arr: readonly unknown[]): number {
  const cached = arrayHashCache.get(arr)
  if (cached !== undefined) return cached
  let h = fnv1a(String(arr.length))
  for (const item of arr) {
    h ^= itemHash(item)
    h = Math.imul(h, 0x01000193)
  }
  const out = h >>> 0
  arrayHashCache.set(arr, out)
  return out
}

/**
 * Сравнить одну таблицу снапшота с текущим состоянием стора. Проверка длины
 * ловит добавления/удаления без хеширования; при равных длинах сравниваются
 * fingerprint'ы (совпадение контента даёт совпадение хеша; вероятность
 * коллизии на одно сравнение ~2^-32).
 */
export function tablesDiffer(a: readonly unknown[], b: readonly unknown[]): boolean {
  if (a === b) return false
  if (a.length !== b.length) return true
  return arrayFingerprint(a) !== arrayFingerprint(b)
}
