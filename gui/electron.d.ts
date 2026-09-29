export interface IElectronAPI {
  dbLoad: (dbName: string) => Promise<boolean>
  chronosOp: (op: unknown) => Promise<unknown>
  dbSelect: <T = any>(query: string, params?: any[]) => Promise<T>
  dbSelectAll: (queries: string[]) => Promise<any[][]>
  dbExecute: (query: string, params?: any[]) => Promise<void>
  showNotification: (title: string, body: string) => Promise<void>
  setAutostart: (enabled: boolean) => Promise<boolean>
  getAutostart: () => Promise<boolean>
  secureSet: (key: string, plain: string) => Promise<boolean>
  secureGet: (key: string) => Promise<string | null>
  secureRemove: (key: string) => Promise<void>
}

declare global {
  interface Window {
    electronAPI?: IElectronAPI
  }
}
