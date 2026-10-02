import { contextBridge, ipcRenderer } from "electron"

contextBridge.exposeInMainWorld("electronAPI", {
  dbLoad: (dbName: string) => ipcRenderer.invoke("db-load", dbName),
  // GUI=MCP: типизированный канал (частичная поверхность). Рабочий транспорт
  // GUI-адаптера — raw-SQL ниже; закрытие — флагом CHRONOS_DENY_RAW_SQL=1.
  chronosOp: (op: unknown) => ipcRenderer.invoke("chronos-op", op),
  dbSelect: (query: string, params?: any[]) => ipcRenderer.invoke("db-select", { query, params }),
  dbSelectAll: (queries: string[]) => ipcRenderer.invoke("db-select-all", { queries }),
  dbExecute: (query: string, params?: any[]) => ipcRenderer.invoke("db-execute", { query, params }),
  showNotification: (title: string, body: string) => ipcRenderer.invoke("show-notification", { title, body }),
  setAutostart: (enabled: boolean) => ipcRenderer.invoke("set-autostart", enabled),
  getAutostart: () => ipcRenderer.invoke("get-autostart"),
  // safeStorage: шифрующее хранилище секретов main-процесса (см. secure-store.ts).
  secureSet: (key: string, plain: string) => ipcRenderer.invoke("secure-set", key, plain),
  secureGet: (key: string) => ipcRenderer.invoke("secure-get", key),
  secureRemove: (key: string) => ipcRenderer.invoke("secure-remove", key),
})
