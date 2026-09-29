// Electron-адаптер SQLite: IPC к main-процессу (better-sqlite3).
// Вся логика схемы — в sql-common.ts (BaseSqlStorage); различается только транспорт.
import type { SqlTransport } from "./sql-common"
import { BaseSqlStorage } from "./sql-common"

export class ElectronSqlStorage extends BaseSqlStorage {
  protected async openTransport(): Promise<SqlTransport> {
    const api = window.electronAPI
    if (!api) {
      throw new Error("Electron API is not available on window. Make sure preload is working.")
    }
    await api.dbLoad("todo.db")
    return {
      select: (sql, params) => api.dbSelect(sql, params as any[]),
      selectAll: (queries) => api.dbSelectAll(queries),
      execute: (sql, params) => api.dbExecute(sql, params as any[]),
    }
  }
}
