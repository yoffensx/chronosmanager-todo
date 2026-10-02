import { getSupabase } from "@chronos/features/auth/lib/supabase";
import { z } from "zod";

// Ответ Edge Function — внешний, невалидированный ввод: схема отсекает лишние
// поля и гарантирует string/массив строк до того, как они попадут в стор.
const AiBreakdownSchema = z.object({
	description: z.string().optional(),
	subtasks: z.array(z.string().min(1)).max(50).optional(),
});

export type AiBreakdown = z.infer<typeof AiBreakdownSchema>;

export async function requestAiBreakdown(
	title: string,
	description: string,
): Promise<AiBreakdown> {
	const supabase = await getSupabase();
	const { data, error } = await supabase.functions.invoke("ai-breakdown", {
		body: { title, description },
	});
	if (error) throw error;
	return AiBreakdownSchema.parse(data ?? {});
}
