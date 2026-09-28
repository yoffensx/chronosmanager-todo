import { contextBridge, ipcRenderer } from "electron"

contextBridge.exposeInMainWorld("electronAPI", {
  dbLoad: (dbName: string) => ipcRenderer.invoke("db-load", dbName),
  // GUI=MCP: типизированный канал; raw-SQL оставлен только для offline-миграции за флагом.
  chronosOp: (op: unknown) => ipcRenderer.invoke("chronos-op", op),
  dbSelect: (query: string, params?: any[]) => ipcRenderer.invoke("db-select", { query, params }),
  dbExecute: (query: string, params?: any[]) => ipcRenderer.invoke("db-execute", { query, params }),
  showNotification: (title: string, body: string) => ipcRenderer.invoke("show-notification", { title, body }),
  setAutostart: (enabled: boolean) => ipcRenderer.invoke("set-autostart", enabled),
  getAutostart: () => ipcRenderer.invoke("get-autostart"),
})
