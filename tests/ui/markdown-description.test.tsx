import { MarkdownDescription } from "@chronos/features/kanban/components/markdown-description";
import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, test } from "vitest";
import { renderWithProviders } from "./helpers";

describe("MarkdownDescription — безопасность рендера", () => {
	test("сырой HTML не исполняется (нет rehype-raw)", () => {
		renderWithProviders(
			<MarkdownDescription
				value={
					'<img src=x onerror="window.__pwned=1"><script>window.__pwned=1</script>'
				}
				onCommit={() => {}}
			/>,
		);
		expect(document.querySelector("img")).toBeNull();
		expect(document.querySelector("script")).toBeNull();
		expect(
			(window as unknown as Record<string, unknown>).__pwned,
		).toBeUndefined();
	});

	test("ссылки открываются в новой вкладке с rel=noopener", () => {
		renderWithProviders(
			<MarkdownDescription
				value="[site](https://example.com)"
				onCommit={() => {}}
			/>,
		);
		const a = document.querySelector("a");
		expect(a).not.toBeNull();
		expect(a!.getAttribute("target")).toBe("_blank");
		expect(a!.getAttribute("rel")).toContain("noopener");
	});
});

describe("MarkdownDescription — редактирование", () => {
	test("клик по тексту включает редактор, blur коммитит изменение", () => {
		const committed: string[] = [];
		renderWithProviders(
			<MarkdownDescription value="hello" onCommit={(v) => committed.push(v)} />,
		);
		fireEvent.click(screen.getByText("hello"));
		const textarea = screen.getByRole("textbox") as HTMLTextAreaElement;
		fireEvent.change(textarea, { target: { value: "changed" } });
		fireEvent.blur(textarea);
		expect(committed).toEqual(["changed"]);
	});

	test("blur без изменений не вызывает onCommit", () => {
		const committed: string[] = [];
		renderWithProviders(
			<MarkdownDescription value="same" onCommit={(v) => committed.push(v)} />,
		);
		fireEvent.click(screen.getByText("same"));
		fireEvent.blur(screen.getByRole("textbox"));
		expect(committed).toEqual([]);
	});
});
