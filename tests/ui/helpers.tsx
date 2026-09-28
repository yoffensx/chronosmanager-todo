import type { ReactElement } from "react"
import { render, type RenderOptions } from "@testing-library/react"
import { ThemeProvider } from "@/shared/lib/theme"
import { UndoProvider } from "@/shared/lib/undo"

/** Обёртка с провайдерами, которые требуют компоненты (настройки, undo). */
export function renderWithProviders(ui: ReactElement, options?: Omit<RenderOptions, "wrapper">) {
  return render(ui, {
    wrapper: ({ children }) => (
      <ThemeProvider>
        <UndoProvider>{children}</UndoProvider>
      </ThemeProvider>
    ),
    ...options,
  })
}
