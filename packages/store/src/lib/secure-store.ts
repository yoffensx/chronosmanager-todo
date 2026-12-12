// Хранилище секретов рантайма. Electron — safeStorage main-процесса (DPAPI/
// Keychain); Tauri — команды secure_set/get/remove (OS keyring: Windows
// Credential Manager/DPAPI, macOS Keychain, Linux Secret Service). В обоих
// случаях открытый текст не сохраняется и вытесняет старый plaintext-аналог
// в localStorage. Остаётся осознанный fallback на localStorage только в
// web/headless рантаймах без безопасного бэкенда.
const FILE_KEY_PREFIX = "secure:";

type TauriInvoke = (cmd: string, args?: Record<string, unknown>) => Promise<unknown>;

function tauriInvoke(): TauriInvoke | null {
	const internals = (
		window as unknown as { __TAURI_INTERNALS__?: { invoke: TauriInvoke } }
	).__TAURI_INTERNALS__;
	return internals?.invoke ?? null;
}

export async function secureSet(key: string, value: string): Promise<void> {
	const api = window.electronAPI;
	if (api?.secureSet && (await api.secureSet(FILE_KEY_PREFIX + key, value))) {
		// Миграция: убрать возможный старый открытый аналог.
		localStorage.removeItem(key);
		return;
	}
	const invoke = tauriInvoke();
	if (invoke) {
		try {
			await invoke("secure_set", { key: FILE_KEY_PREFIX + key, value });
			localStorage.removeItem(key);
			return;
		} catch {
			// Keyring недоступен (headless/CI) — fallback ниже.
		}
	}
	localStorage.setItem(key, value);
}

export async function secureGet(key: string): Promise<string | null> {
	const api = window.electronAPI;
	if (api?.secureGet) {
		const v = await api.secureGet(FILE_KEY_PREFIX + key);
		if (v !== null) return v;
	}
	const invoke = tauriInvoke();
	if (invoke) {
		try {
			const v = await invoke("secure_get", { key: FILE_KEY_PREFIX + key });
			if (typeof v === "string") return v;
		} catch {
			// Fallback ниже (в т.ч. legacy-токен для миграции в hydrate).
		}
	}
	return localStorage.getItem(key);
}

export async function secureRemove(key: string): Promise<void> {
	const api = window.electronAPI;
	if (api?.secureRemove) await api.secureRemove(FILE_KEY_PREFIX + key);
	const invoke = tauriInvoke();
	if (invoke) {
		try {
			await invoke("secure_remove", { key: FILE_KEY_PREFIX + key });
		} catch {
			// Fallback ниже всё равно чистит localStorage.
		}
	}
	localStorage.removeItem(key);
}
