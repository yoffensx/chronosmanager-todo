export interface IElectronAPI {
  dbLoad: (dbName: string) => Promise<boolean>
  chronosOp: (op: unknown) => Promise<unknown>
  dbSelect: <T = any>(query: string, params?: any[]) => Promise<T>
  dbExecute: (query: string, params?: any[]) => Promise<void>
  showNotification: (title: string, body: string) => Promise<void>
  setAutostart: (enabled: boolean) => Promise<boolean>
  getAutostart: () => Promise<boolean>
}

declare global {
  interface Window {
    electronAPI?: IElectronAPI
  }
}
