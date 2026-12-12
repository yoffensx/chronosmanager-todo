"use client";

import { isTauri } from "@chronos/storage/index.ts";
import { guard } from "@chronos/store/lib/errors";
import { Button } from "@chronos/ui/primitives/button";
import { Checkbox } from "@chronos/ui/primitives/checkbox";
import { Rocket } from "lucide-react";
import { useEffect, useState } from "react";

/**
 * Autostart toggle — only rendered inside the Tauri desktop app.
 */
export function AutostartToggle() {
	const [enabled, setEnabled] = useState<boolean | null>(null);

	useEffect(() => {
		if (!isTauri()) return;
		import("@tauri-apps/plugin-autostart")
			.then((m) => m.isEnabled())
			.then(setEnabled)
			.catch(() => setEnabled(null));
	}, []);

	if (!isTauri() || enabled === null) return null;

	const toggle = () => {
		guard(async () => {
			const m = await import("@tauri-apps/plugin-autostart");
			if (enabled) {
				await m.disable();
				setEnabled(false);
			} else {
				await m.enable();
				setEnabled(true);
			}
		});
	};

	return (
		<Button
			variant="ghost"
			size="sm"
			onClick={toggle}
			className="w-full justify-start text-muted-foreground hover:text-foreground"
		>
			<Rocket className="h-4 w-4" />
			Автозапуск
			<Checkbox checked={enabled} className="pointer-events-none ml-auto" />
		</Button>
	);
}
