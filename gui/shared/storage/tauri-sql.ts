// Tauri-адаптер SQLite: tauri-plugin-sql (sqlx); миграции применяет Rust-сторона
// (src-tauri/src/db.rs). Вся логика схемы — в sql-common.ts (BaseSqlStorage);
// различается только транспорт.
import Database from "@tauri-apps/plugin-sql"
import type { SqlTransport } from "./sql-common"
import { BaseSqlStorage } from "./sql-common"

export class TauriSqlStorage extends BaseSqlStorage {
  protected async openTransport(): Promise<SqlTransport> {
    const db = await Database.load("sqlite:todo.db")
    return {
      select: (sql, params) => db.select(sql, params),
      execute: async (sql, params) => {
        await db.execute(sql, params)
      },
    }
  }
}
