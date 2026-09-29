// Tauri-адаптер SQLite: tauri-plugin-sql (sqlx); миграции применяет Rust-сторона
// (src-tauri/src/db.rs). Вся логика схемы — в sql-common.ts (BaseSqlStorage);
// различается только транспорт.
import Database from "@tauri-apps/plugin-sql"
import { invoke } from "@tauri-apps/api/core"
import type { SqlTransport } from "./sql-common"
import { BaseSqlStorage } from "./sql-common"

export class TauriSqlStorage extends BaseSqlStorage {
  protected async openTransport(): Promise<SqlTransport> {
    const db = await Database.load("sqlite:todo.db")

    // tauri-plugin-sql держит пул соединений sqlx: BEGIN/COMMIT отдельными
    // вызовами уезжают на разные коннекты и падают с «cannot commit — no
    // transaction is active», а параллельные записи на разных коннектах —
    // с «database is locked». Поэтому ВСЕ записи идут через команду
    // sql_batch (src/commands/mod.rs): транзакция буферизуется между BEGIN
    // и COMMIT и выполняется одним батчем, одиночная запись — батчем из
    // одного стейтмента. В Rust у батча единый write-коннект на процесс
    // (max_connections = 1), так что writer-writer конфликтов не бывает.
    let txBuffer: { sql: string; values: unknown[] }[] | null = null
    const flush = async () => {
      const batch = txBuffer ?? []
      txBuffer = null
      if (batch.length > 0) {
        await invoke("sql_batch", { db: "sqlite:todo.db", statements: batch })
      }
    }

    return {
      select: (sql, params) => db.select(sql, params),
      // Батч-выборка одним IPC-хопом (sql_select_batch, src/commands/mod.rs):
      // полный снапшот load() — это 9 SELECT, по одному вызову plugin-sql на
      // каждый было неоправданно долго.
      selectAll: async (queries) =>
        invoke<unknown[][]>("sql_select_batch", { db: "sqlite:todo.db", queries }),
      execute: async (sql, params) => {
        const op = sql.trim().toUpperCase()
        if (op === "BEGIN") {
          if (txBuffer) throw new Error("nested SQL transaction is not supported")
          txBuffer = []
          return
        }
        if (op === "COMMIT") return flush()
        if (op === "ROLLBACK") {
          txBuffer = null
          return
        }
        if (txBuffer) {
          txBuffer.push({ sql, values: params ?? [] })
          return
        }
        await invoke("sql_batch", {
          db: "sqlite:todo.db",
          statements: [{ sql, values: params ?? [] }],
        })
      },
    }
  }
}
