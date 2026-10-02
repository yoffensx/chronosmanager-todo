import { LayoutGrid } from "lucide-react";
import { useMemo } from "react";
import { useParams } from "react-router-dom";
import { Board } from "@/features/kanban/components/board";
import { useI18n } from "@/shared/lib/i18n";
import { useStore } from "@/shared/lib/store";

export function BoardPage() {
	const { boardId } = useParams();
	const boards = useStore((s) => s.boards);
	const { t } = useI18n();

	const sorted = useMemo(
		() => [...boards].sort((a, b) => a.position - b.position),
		[boards],
	);
	const board = useMemo(
		() => (boardId ? boards.find((b) => b.id === boardId) : sorted[0]),
		[boardId, boards, sorted],
	);

	if (!board) {
		return (
			<div className="flex h-full flex-col items-center justify-center gap-3 text-muted-foreground">
				<LayoutGrid className="h-10 w-10 opacity-40" />
				<p className="text-sm">{t("noBoardsHint")}</p>
			</div>
		);
	}

	return <Board key={board.id} board={board} />;
}
