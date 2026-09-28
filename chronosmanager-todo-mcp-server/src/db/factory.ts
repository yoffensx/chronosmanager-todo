import * as fs from "fs";
import * as path from "path";
import { DbClient } from "./types.js";
import { SupabaseDbClient } from "./supabase.js";
import { SqliteDbClient, findDefaultSqlite } from "./sqlite.js";

export function initializeDb(): DbClient {
  const supabaseUrl = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
  const supabaseKey = process.env.VITE_SUPABASE_ANON_KEY || process.env.SUPABASE_KEY;
  const supabaseUserId = process.env.VITE_SUPABASE_USER_ID || process.env.SUPABASE_USER_ID;

  if (process.env.SQLITE_PATH) {
    console.error(`[MCP] Explicit SQLITE_PATH provided, using local database: ${process.env.SQLITE_PATH}`);
    const sqlitePath = process.env.SQLITE_PATH;
    const dir = path.dirname(sqlitePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    return new SqliteDbClient(sqlitePath);
  } else if (supabaseUrl && supabaseKey) {
    console.error("[MCP] Initializing Supabase cloud sync DB client...");
    return new SupabaseDbClient(supabaseUrl, supabaseKey, supabaseUserId);
  } else {
    const sqlitePath = findDefaultSqlite();
    console.error(`[MCP] Initializing local SQLite DB client at: ${sqlitePath}...`);
    // Ensure directory exists
    const dir = path.dirname(sqlitePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    return new SqliteDbClient(sqlitePath);
  }
}
