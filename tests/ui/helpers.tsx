import { UndoProvider } from "@chronos/ui/components/undo";
import { ThemeProvider } from "@chronos/ui/theme";
import { type RenderOptions, render } from "@testing-library/react";
import type { ReactElement } from "react";

/** Обёртка с провайдерами, которые требуют компоненты (настройки, undo). */
export function renderWithProviders(
	ui: ReactElement,
	options?: Omit<RenderOptions, "wrapper">,
) {
	return render(ui, {
		wrapper: ({ children }) => (
			<ThemeProvider>
				<UndoProvider>{children}</UndoProvider>
			</ThemeProvider>
		),
		...options,
	});
}
