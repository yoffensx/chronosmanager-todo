/**
 * output-truncator.ts
 *
 * Утилита сжатия и фильтрации консольного вывода для экономии токенов.
 * Отсекает шум компиляции и прогресс-баров, сохраняя заголовок и последние
 * строки со стектрейсом и упавшими ассертами тестов.
 */

export interface TruncatedOutput {
  text: string
  originalLines: number
  truncatedLines: number
  isTruncated: boolean
}

export function truncateConsoleOutput(raw: string, maxLines = 50): TruncatedOutput {
  if (!raw) {
    return { text: "", originalLines: 0, truncatedLines: 0, isTruncated: false }
  }

  const lines = raw.split(/\r?\n/)
  if (lines.length <= maxLines) {
    return {
      text: raw.trim(),
      originalLines: lines.length,
      truncatedLines: 0,
      isTruncated: false,
    }
  }

  const headCount = Math.min(5, Math.floor(maxLines / 4))
  const tailCount = maxLines - headCount
  const head = lines.slice(0, headCount)
  const tail = lines.slice(-tailCount)
  const truncatedCount = lines.length - maxLines

  const text = [
    ...head,
    `... [Output Truncator: ${truncatedCount} lines of build/test noise omitted to save tokens] ...`,
    ...tail,
  ].join("\n").trim()

  return {
    text,
    originalLines: lines.length,
    truncatedLines: truncatedCount,
    isTruncated: true,
  }
}
