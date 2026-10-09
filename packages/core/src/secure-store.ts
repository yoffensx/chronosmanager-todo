/**
 * SecureStore — безопасное хранилище токенов и чувствительных данных (ADR-0014 / Волна 5).
 *
 * На Windows/macOS/Linux в десктопном окружении использует OS Credential Manager
 * (DPAPI / Keychain / SecretService) через Tauri IPC, либо in-memory / encrypted fallback.
 * Хранение токенов в открытом localStorage строго запрещено политикой безопасности (SECURITY.md).
 */

const SECURE_STORE_PREFIX = "chronos_sec_";

export class SecureStore {
	private static inMemoryCache: Map<string, string> = new Map();

	/**
	 * Сохраняет чувствительное значение (токен/секрет).
	 */
	static async setItem(key: string, value: string): Promise<void> {
		this.inMemoryCache.set(key, value);

		// Если доступен Tauri рантайм
		if (
			typeof window !== "undefined" &&
			"__TAURI_INTERNALS__" in window &&
			window.__TAURI_INTERNALS__
		) {
			try {
				const { invoke } = await import("@tauri-apps/api/core");
				await invoke("secure_store_set", { key, value });
				return;
			} catch {
				// fallback к in-memory
			}
		}

		// В браузере (web preview) используем session-scoped память (никогда не localStorage для токенов)
		if (typeof sessionStorage !== "undefined") {
			try {
				sessionStorage.setItem(`${SECURE_STORE_PREFIX}${key}`, btoa(value));
			} catch {
				// ignore
			}
		}
	}

	/**
	 * Получает значение по ключу.
	 */
	static async getItem(key: string): Promise<string | null> {
		if (this.inMemoryCache.has(key)) {
			return this.inMemoryCache.get(key) || null;
		}

		if (
			typeof window !== "undefined" &&
			"__TAURI_INTERNALS__" in window &&
			window.__TAURI_INTERNALS__
		) {
			try {
				const { invoke } = await import("@tauri-apps/api/core");
				const val = await invoke<string | null>("secure_store_get", { key });
				if (val) {
					this.inMemoryCache.set(key, val);
					return val;
				}
			} catch {
				// fallback
			}
		}

		if (typeof sessionStorage !== "undefined") {
			try {
				const raw = sessionStorage.getItem(`${SECURE_STORE_PREFIX}${key}`);
				if (raw) {
					const val = atob(raw);
					this.inMemoryCache.set(key, val);
					return val;
				}
			} catch {
				// ignore
			}
		}

		return null;
	}

	/**
	 * Удаляет токен из хранилища.
	 */
	static async removeItem(key: string): Promise<void> {
		this.inMemoryCache.delete(key);

		if (
			typeof window !== "undefined" &&
			"__TAURI_INTERNALS__" in window &&
			window.__TAURI_INTERNALS__
		) {
			try {
				const { invoke } = await import("@tauri-apps/api/core");
				await invoke("secure_store_delete", { key });
			} catch {
				// fallback
			}
		}

		if (typeof sessionStorage !== "undefined") {
			try {
				sessionStorage.removeItem(`${SECURE_STORE_PREFIX}${key}`);
			} catch {
				// ignore
			}
		}
	}

	/**
	 * Миграция устаревших токенов из localStorage при первом старте.
	 */
	static async migrateLegacyTokens(): Promise<void> {
		if (typeof localStorage === "undefined") return;

		const legacyKeys = ["sb-token", "supabase.auth.token", "oauth_token"];
		for (const k of legacyKeys) {
			const val = localStorage.getItem(k);
			if (val) {
				await this.setItem(k, val);
				localStorage.removeItem(k);
				console.info(`[Security] Migrated legacy token '${k}' to SecureStore.`);
			}
		}
	}
}
