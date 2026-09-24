/**
 * Pure domain text processing utilities.
 *
 * Invariants:
 * - 100% in-memory testable, zero host I/O.
 * - Robust fuzzy string similarity for task deduplication.
 * - Bidirectional Markdown checkbox parsing and synchronization.
 */

/**
 * Calculates string similarity score between 0.0 and 1.0.
 * Uses a hybrid approach: normalized token Jaccard + character bigram Dice coefficient.
 */
export function calculateSimilarity(str1: string, str2: string): number {
	const clean = (s: string) =>
		s
			.toLowerCase()
			.replace(/\[[^\]]+\]/g, " ") // Strip [tags]
			.replace(/[^\p{L}\p{N}\s]/gu, " ") // Keep only letters, numbers, spaces
			.replace(/\s+/g, " ")
			.trim();

	const s1 = clean(str1);
	const s2 = clean(str2);

	if (s1 === s2) return 1.0;
	if (s1.length === 0 || s2.length === 0) return 0.0;

	// 1. Token Jaccard similarity
	const tokens1 = new Set(s1.split(" ").filter((w) => w.length > 1));
	const tokens2 = new Set(s2.split(" ").filter((w) => w.length > 1));

	let tokenScore = 0.0;
	if (tokens1.size > 0 && tokens2.size > 0) {
		let intersection = 0;
		for (const t of tokens1) {
			if (tokens2.has(t)) intersection++;
		}
		const union = new Set([...tokens1, ...tokens2]).size;
		tokenScore = union > 0 ? intersection / union : 0.0;
	}

	// 2. Character Bigram Dice similarity
	const getBigrams = (str: string) => {
		const bigrams = new Map<string, number>();
		for (let i = 0; i < str.length - 1; i++) {
			const bg = str.slice(i, i + 2);
			bigrams.set(bg, (bigrams.get(bg) || 0) + 1);
		}
		return bigrams;
	};

	const bg1 = getBigrams(s1);
	const bg2 = getBigrams(s2);

	let bgIntersection = 0;
	for (const [bg, count1] of bg1.entries()) {
		const count2 = bg2.get(bg) || 0;
		bgIntersection += Math.min(count1, count2);
	}

	const totalBg = Math.max(1, s1.length - 1 + (s2.length - 1));
	const diceScore = (2.0 * bgIntersection) / totalBg;

	// Weighted blend: 60% token overlap, 40% character dice
	return tokenScore * 0.6 + diceScore * 0.4;
}

export interface ParsedCheckbox {
	title: string;
	done: boolean;
	position: number;
}

/**
 * Extracts markdown checklist items (- [ ] or - [x]) from markdown text.
 */
export function parseMarkdownCheckboxes(markdown: string): ParsedCheckbox[] {
	if (!markdown) return [];

	const lines = markdown.split(/\r?\n/);
	const result: ParsedCheckbox[] = [];
	const checkboxRegex = /^\s*[-*+]\s+\[([ xX])\]\s+(.+)$/;

	let pos = 0;
	for (const line of lines) {
		const match = line.match(checkboxRegex);
		if (match) {
			const done = match[1].toLowerCase() === "x";
			const title = match[2].trim();
			result.push({
				title,
				done,
				position: pos++,
			});
		}
	}

	return result;
}

/**
 * Synchronizes checklist items in markdown body with updated subtask states.
 */
export function syncMarkdownCheckboxes(
	markdown: string,
	subtasks: Array<{ title: string; done: boolean }>,
): string {
	if (!markdown) return markdown;

	const stateMap = new Map<string, boolean>();
	for (const s of subtasks) {
		stateMap.set(s.title.trim().toLowerCase(), s.done);
	}

	const lines = markdown.split(/\r?\n/);
	const checkboxRegex = /^(\s*[-*+]\s+\[)([ xX])(\]\s+)(.+)$/;

	const updated = lines.map((line) => {
		const match = line.match(checkboxRegex);
		if (match) {
			const prefix = match[1];
			const middle = match[3];
			const title = match[4].trim();
			const titleLower = title.toLowerCase();

			if (stateMap.has(titleLower)) {
				const isDone = stateMap.get(titleLower)!;
				return `${prefix}${isDone ? "x" : " "}${middle}${title}`;
			}
		}
		return line;
	});

	return updated.join("\n");
}

/**
 * Removes the checkbox line for the given subtask title from a markdown body.
 *
 * Bidirectional sync re-derives subtasks from body checkboxes, so a deleted
 * subtask whose checkbox line stays in the description would be resurrected
 * on the next read. Deletion and rename must scrub the line explicitly.
 */
export function removeCheckboxLine(markdown: string, title: string): string {
	if (!markdown) return markdown;

	const target = title.trim().toLowerCase();
	const lines = markdown.split(/\r?\n/);
	const filtered = lines.filter((line) => {
		const match = line.match(/^(\s*[-*+]\s+\[)([ xX])(\]\s+)(.+)$/);
		if (!match) return true;
		return match[4].trim().toLowerCase() !== target;
	});
	return filtered.join("\n");
}
