import type { Priority } from "@chronos/core/types";
import { useI18n } from "@chronos/i18n";
import { cn } from "@chronos/ui/lib/utils";
import { Flag } from "lucide-react";

const COLOR: Record<Priority, string> = {
	high: "text-priority-high",
	medium: "text-priority-medium",
	low: "text-priority-low",
};

export function priorityColor(priority: Priority): string {
	switch (priority) {
		case "high":
			return "var(--priority-high)";
		case "medium":
			return "var(--priority-medium)";
		case "low":
			return "var(--priority-low)";
	}
}

export function PriorityBadge({
	priority,
	showLabel = false,
	className,
}: {
	priority: Priority;
	showLabel?: boolean;
	className?: string;
}) {
	const { priorityLabel } = useI18n();
	return (
		<span
			className={cn(
				"inline-flex items-center gap-1",
				COLOR[priority],
				className,
			)}
		>
			<Flag
				className="h-3.5 w-3.5"
				fill={priority === "high" ? "currentColor" : "none"}
			/>
			{showLabel && <span className="text-xs">{priorityLabel(priority)}</span>}
		</span>
	);
}
