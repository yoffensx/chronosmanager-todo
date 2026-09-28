// Хранилище секретов рантайма. В Electron — safeStorage main-процесса (DPAPI/
// Keychain): шифротекст лежит в userData, открытый текст не сохраняется и
// вытесняет старый plaintext-аналог. В остальных рантаймах (Tauri, web) —
// осознанный fallback на открытый localStorage.
const FILE_KEY_PREFIX = "secure:"

export async function secureSet(key: string, value: string): Promise<void> {
  const api = window.electronAPI
  if (api?.secureSet && (await api.secureSet(FILE_KEY_PREFIX + key, value))) {
    // Миграция: убрать возможный старый открытый аналог.
    localStorage.removeItem(key)
    return
  }
  localStorage.setItem(key, value)
}

export async function secureGet(key: string): Promise<string | null> {
  const api = window.electronAPI
  if (api?.secureGet) {
    const v = await api.secureGet(FILE_KEY_PREFIX + key)
    if (v !== null) return v
  }
  return localStorage.getItem(key)
}

export async function secureRemove(key: string): Promise<void> {
  const api = window.electronAPI
  if (api?.secureRemove) await api.secureRemove(FILE_KEY_PREFIX + key)
  localStorage.removeItem(key)
}
