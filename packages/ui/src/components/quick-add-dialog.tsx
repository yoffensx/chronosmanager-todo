"use client";

import { useI18n } from "@chronos/i18n";
import { useStore } from "@chronos/store/index.tsx";
import { guard } from "@chronos/store/lib/errors";
import { Button } from "@chronos/ui/primitives/button";
import { DatePicker } from "@chronos/ui/primitives/date-picker";
import {
	Dialog,
	DialogContent,
	DialogHeader,
	DialogTitle,
} from "@chronos/ui/primitives/dialog";
import { Input } from "@chronos/ui/primitives/input";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@chronos/ui/primitives/select";
import { Zap } from "lucide-react";
import { useEffect, useState } from "react";
import { useShallow } from "zustand/react/shallow";

export function QuickAddDialog({
	open,
	onOpenChange,
	initialDue = null,
	initialTitle = "",
}: {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	/** Предзаполненная дата дедлайна (напр. «сегодня» из хоткея). */
	initialDue?: string | null;
	/** Предзаполненный заголовок (напр. из командной палитры). */
	initialTitle?: string;
}) {
	const { boards, columns, addTask } = useStore(
		useShallow((s) => ({
			boards: s.boards,
			columns: s.columns,
			addTask: s.addTask,
		})),
	);
	const { t } = useI18n();
	const [title, setTitle] = useState("");
	const [boardId, setBoardId] = useState("");
	const [due, setDue] = useState<string | null>(null);

	useEffect(() => {
		if (open) {
			setTitle(initialTitle);
			setDue(initialDue);
		}
	}, [open, initialDue, initialTitle]);

	const effectiveBoardId = boardId || boards[0]?.id || "";
	const targetColumn = columns
		.filter((c) => c.boardId === effectiveBoardId)
		.sort((a, b) => a.position - b.position)[0];

	const submit = () => {
		const trimmed = title.trim();
		if (!trimmed || !targetColumn) return;
		guard(async () => {
			await addTask({
				columnId: targetColumn.id,
				boardId: effectiveBoardId,
				title: trimmed,
				dueDate: due,
			});
			onOpenChange(false);
		});
	};

	return (
		<Dialog open={open} onOpenChange={onOpenChange}>
			<DialogContent className="max-w-md">
				<DialogHeader>
					<DialogTitle className="flex items-center gap-2">
						<Zap className="h-4 w-4 text-primary" />
						{t("quickTask")}
					</DialogTitle>
				</DialogHeader>

				<div className="flex flex-col gap-3">
					<Input
						autoFocus
						value={title}
						onChange={(e) => setTitle(e.target.value)}
						placeholder={t("whatToDo")}
						onKeyDown={(e) => {
							if (e.nativeEvent.isComposing || e.keyCode === 229) return;
							if (e.key === "Enter") submit();
						}}
					/>

					<div className="flex gap-2">
						{boards.length > 1 && (
							<Select value={effectiveBoardId} onValueChange={setBoardId}>
								<SelectTrigger className="flex-1" aria-label={t("board")}>
									<SelectValue placeholder={t("board")} />
								</SelectTrigger>
								<SelectContent>
									{boards.map((b) => (
										<SelectItem key={b.id} value={b.id}>
											{b.name}
										</SelectItem>
									))}
								</SelectContent>
							</Select>
						)}
						<DatePicker
							value={due}
							placeholder={t("datePlaceholder")}
							className="w-40"
							onChange={({ date }) => setDue(date)}
						/>
					</div>

					<Button onClick={submit} disabled={!title.trim() || !targetColumn}>
						{t("addTask")}
					</Button>
				</div>
			</DialogContent>
		</Dialog>
	);
}
