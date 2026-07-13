import { contextBridge, ipcRenderer } from "electron"

contextBridge.exposeInMainWorld("electronAPI", {
  dbLoad: (dbName: string) => ipcRenderer.invoke("db-load", dbName),
  dbSelect: (query: string, params?: any[]) => ipcRenderer.invoke("db-select", { query, params }),
  dbExecute: (query: string, params?: any[]) => ipcRenderer.invoke("db-execute", { query, params }),
  showNotification: (title: string, body: string) => ipcRenderer.invoke("show-notification", { title, body }),
  setAutostart: (enabled: boolean) => ipcRenderer.invoke("set-autostart", enabled),
  getAutostart: () => ipcRenderer.invoke("get-autostart"),
})
