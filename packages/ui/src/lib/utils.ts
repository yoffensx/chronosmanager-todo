import { uid } from "@chronos/core/uid";
import { type ClassValue, clsx } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
	return twMerge(clsx(inputs));
}

// Реэкспорт SSOT-генератора идентификаторов (совместимость старых импортов)
export { uid };
