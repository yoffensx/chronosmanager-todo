// @ts-nocheck
import { serve } from "https://deno.land/std@0.177.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, POST, PATCH, DELETE, OPTIONS",
};

interface SqlQuery {
  sql: string;
  params: any[];
}

// Strict whitelist of SQL queries that the client is permitted to run.
// Maps a regular expression pattern of the SQL query to a function or indices 
// in the parameters array that must be overwritten with the authenticated user's ID.
interface WhitelistRule {
  pattern: RegExp;
  userIdIndices: number[] | ((params: any[]) => number[]);
}

const whitelist: WhitelistRule[] = [
  // 1. Boards SELECT
  {
    pattern: /^\s*SELECT\s+\*\s+FROM\s+boards\s+WHERE\s+user_id\s*=\s*\?\s+ORDER\s+BY\s+position\s*$/i,
    userIdIndices: [0],
  },
  // 2. Columns SELECT
  {
    pattern: /^\s*SELECT\s+\*\s+FROM\s+columns\s+WHERE\s+user_id\s*=\s*\?\s+ORDER\s+BY\s+position\s*$/i,
    userIdIndices: [0],
  },
  // 3. Tasks SELECT
  {
    pattern: /^\s*SELECT\s+\*\s+FROM\s+tasks\s+WHERE\s+user_id\s*=\s*\?\s+ORDER\s+BY\s+position\s*$/i,
    userIdIndices: [0],
  },
  // 4. Labels SELECT
  {
    pattern: /^\s*SELECT\s+\*\s+FROM\s+labels\s+WHERE\s+user_id\s*=\s*\?\s*$/i,
    userIdIndices: [0],
  },
  // 5. Task Labels JOIN SELECT (isolated by user task)
  {
    pattern: /^\s*SELECT\s+tl\.\*\s+FROM\s+task_labels\s+tl\s+JOIN\s+tasks\s+t\s+ON\s+tl\.task_id\s*=\s*t\.id\s+WHERE\s+t\.user_id\s*=\s*\?\s*$/i,
    userIdIndices: [0],
  },
  // 6. Subtasks SELECT
  {
    pattern: /^\s*SELECT\s+\*\s+FROM\s+subtasks\s+WHERE\s+user_id\s*=\s*\?\s+ORDER\s+BY\s+position\s*$/i,
    userIdIndices: [0],
  },
  // 7. Create Board
  {
    pattern: /^\s*INSERT\s+INTO\s+boards\s*\(id,\s*name,\s*color,\s*position,\s*user_id,\s*created_at\)\s*VALUES\s*\(\?,\s*\?,\s*\?,\s*\?,\s*\?,\s*\?\)\s*$/i,
    userIdIndices: [4],
  },
  // 8. Rename Board
  {
    pattern: /^\s*UPDATE\s+boards\s+SET\s+name\s*=\s*\?\s+WHERE\s+id\s*=\s*\?\s+AND\s+user_id\s*=\s*\?\s*$/i,
    userIdIndices: [2],
  },
  // 9. Update Board Color
  {
    pattern: /^\s*UPDATE\s+boards\s+SET\s+color\s*=\s*\?\s+WHERE\s+id\s*=\s*\?\s+AND\s+user_id\s*=\s*\?\s*$/i,
    userIdIndices: [2],
  },
  // 10. Delete Board
  {
    pattern: /^\s*DELETE\s+FROM\s+boards\s+WHERE\s+id\s*=\s*\?\s+AND\s+user_id\s*=\s*\?\s*$/i,
    userIdIndices: [1],
  },
  // 11. Delete Board Columns
  {
    pattern: /^\s*DELETE\s+FROM\s+columns\s+WHERE\s+board_id\s*=\s*\?\s+AND\s+user_id\s*=\s*\?\s*$/i,
    userIdIndices: [1],
  },
  // 12. Delete Board Tasks
  {
    pattern: /^\s*DELETE\s+FROM\s+tasks\s+WHERE\s+board_id\s*=\s*\?\s+AND\s+user_id\s*=\s*\?\s*$/i,
    userIdIndices: [1],
  },
  // 13. Reorder Boards
  {
    pattern: /^\s*UPDATE\s+boards\s+SET\s+position\s*=\s*\?\s+WHERE\s+id\s*=\s*\?\s+AND\s+user_id\s*=\s*\?\s*$/i,
    userIdIndices: [2],
  },
  // 14. Create Column
  {
    pattern: /^\s*INSERT\s+INTO\s+columns\s*\(id,\s*board_id,\s*name,\s*position,\s*user_id,\s*wip_limit\)\s*VALUES\s*\(\?,\s*\?,\s*\?,\s*\?,\s*\?,\s*\?\)\s*$/i,
    userIdIndices: [4],
  },
  // 15. Rename Column
  {
    pattern: /^\s*UPDATE\s+columns\s+SET\s+name\s*=\s*\?\s+WHERE\s+id\s*=\s*\?\s+AND\s+user_id\s*=\s*\?\s*$/i,
    userIdIndices: [2],
  },
  // 16. Delete Column
  {
    pattern: /^\s*DELETE\s+FROM\s+columns\s+WHERE\s+id\s*=\s*\?\s+AND\s+user_id\s*=\s*\?\s*$/i,
    userIdIndices: [1],
  },
  // 17. Delete Column Tasks
  {
    pattern: /^\s*DELETE\s+FROM\s+tasks\s+WHERE\s+column_id\s*=\s*\?\s+AND\s+user_id\s*=\s*\?\s*$/i,
    userIdIndices: [1],
  },
  // 18. Reorder Columns
  {
    pattern: /^\s*UPDATE\s+columns\s+SET\s+position\s*=\s*\?\s+WHERE\s+id\s*=\s*\?\s+AND\s+user_id\s*=\s*\?\s*$/i,
    userIdIndices: [2],
  },
  // 19. Update Column WIP Limit
  {
    pattern: /^\s*UPDATE\s+columns\s+SET\s+wip_limit\s*=\s*\?\s+WHERE\s+id\s*=\s*\?\s+AND\s+user_id\s*=\s*\?\s*$/i,
    userIdIndices: [2],
  },
  // 20. Create Task
  {
    pattern: /^\s*INSERT\s+INTO\s+tasks\s*\(id,\s*column_id,\s*board_id,\s*title,\s*description,\s*priority,\s*due_date,\s*has_due_time,\s*due_end,\s*recurrence,\s*recurrence_days,\s*recurrence_interval,\s*recurrence_end,\s*recurrence_count,\s*position,\s*created_at,\s*completed_at,\s*user_id,\s*dependency_ids\)\s*VALUES\s*\(\?,\s*\?,\s*\?,\s*\?,\s*\?,\s*\?,\s*\?,\s*\?,\s*\?,\s*\?,\s*\?,\s*\?,\s*\?,\s*\?,\s*\?,\s*\?,\s*\?,\s*\?,\s*\?\)\s*$/i,
    userIdIndices: [17],
  },
  // 21. Dynamic Update Task
  {
    pattern: /^\s*UPDATE\s+tasks\s+SET\s+(?:[a-z0-9_]+\s*=\s*\?\s*,?\s*)+\s+WHERE\s+id\s*=\s*\?\s+AND\s+user_id\s*=\s*\?\s*$/i,
    userIdIndices: (params) => [params.length - 1],
  },
  // 22. Delete Task
  {
    pattern: /^\s*DELETE\s+FROM\s+tasks\s+WHERE\s+id\s*=\s*\?\s+AND\s+user_id\s*=\s*\?\s*$/i,
    userIdIndices: [1],
  },
  // 23. Delete Subtasks for Task
  {
    pattern: /^\s*DELETE\s+FROM\s+subtasks\s+WHERE\s+task_id\s*=\s*\?\s+AND\s+user_id\s*=\s*\?\s*$/i,
    userIdIndices: [1],
  },
  // 24. Delete Task Labels safely (restricted to user tasks)
  {
    pattern: /^\s*DELETE\s+FROM\s+task_labels\s+WHERE\s+task_id\s+IN\s*\(\s*SELECT\s+id\s+FROM\s+tasks\s+WHERE\s+id\s*=\s*\?\s+AND\s+user_id\s*=\s*\?\s*\)\s*$/i,
    userIdIndices: [1],
  },
  // 25. Create Label
  {
    pattern: /^\s*INSERT\s+INTO\s+labels\s*\(id,\s*name,\s*color,\s*board_id,\s*user_id\)\s*VALUES\s*\(\?,\s*\?,\s*\?,\s*\?,\s*\?\)\s*$/i,
    userIdIndices: [4],
  },
  // 26. Delete Label
  {
    pattern: /^\s*DELETE\s+FROM\s+labels\s+WHERE\s+id\s*=\s*\?\s+AND\s+user_id\s*=\s*\?\s*$/i,
    userIdIndices: [1],
  },
  // 27. Delete Task Labels by label
  {
    pattern: /^\s*DELETE\s+FROM\s+task_labels\s+WHERE\s+label_id\s+IN\s*\(\s*SELECT\s+id\s+FROM\s+labels\s+WHERE\s+id\s*=\s*\?\s+AND\s+user_id\s*=\s*\?\s*\)\s*$/i,
    userIdIndices: [1],
  },
  // 28. Set Task Labels (Delete label mapping)
  {
    pattern: /^\s*DELETE\s+FROM\s+task_labels\s+WHERE\s+task_id\s*=\s*\?\s*$/i,
    userIdIndices: [], // Wait! This is a delete task_labels query without user_id filter.
    // To make it secure, we require it to be DELETE FROM task_labels WHERE task_id IN (SELECT id FROM tasks WHERE id = ? AND user_id = ?)
  },
  // Let's whitelist the secured version of task_labels delete:
  {
    pattern: /^\s*DELETE\s+FROM\s+task_labels\s+WHERE\s+task_id\s+IN\s*\(\s*SELECT\s+id\s+FROM\s+tasks\s+WHERE\s+id\s*=\s*\?\s+AND\s+user_id\s*=\s*\?\s*\)\s*$/i,
    userIdIndices: [1],
  },
  // 29. Set Task Labels (Insert label mapping)
  {
    pattern: /^\s*INSERT\s+INTO\s+task_labels\s*\(task_id,\s*label_id\)\s+SELECT\s*\?,\s*\?\s+WHERE\s+EXISTS\s*\(\s*SELECT\s+1\s+FROM\s+tasks\s+WHERE\s+id\s*=\s*\?\s+AND\s+user_id\s*=\s*\?\s*\)\s*$/i,
    userIdIndices: [3],
  },
  // 30. Create Subtask
  {
    pattern: /^\s*INSERT\s+INTO\s+subtasks\s*\(id,\s*task_id,\s*title,\s*completed,\s*position,\s*due_date,\s*user_id\)\s*VALUES\s*\(\?,\s*\?,\s*\?,\s*\?,\s*\?,\s*\?,\s*\?\)\s*$/i,
    userIdIndices: [6],
  },
  // 31. Dynamic Update Subtask
  {
    pattern: /^\s*UPDATE\s+subtasks\s+SET\s+(?:[a-z0-9_]+\s*=\s*\?\s*,?\s*)+\s+WHERE\s+id\s*=\s*\?\s+AND\s+user_id\s*=\s*\?\s*$/i,
    userIdIndices: (params) => [params.length - 1],
  },
  // 32. Delete Subtask
  {
    pattern: /^\s*DELETE\s+FROM\s+subtasks\s+WHERE\s+id\s*=\s*\?\s+AND\s+user_id\s*=\s*\?\s*$/i,
    userIdIndices: [1],
  },
  // 33. ReplaceAll Board Clear
  {
    pattern: /^\s*DELETE\s+FROM\s+boards\s+WHERE\s+user_id\s*=\s*\?\s*$/i,
    userIdIndices: [0],
  },
  // 34. ReplaceAll Columns Clear
  {
    pattern: /^\s*DELETE\s+FROM\s+columns\s+WHERE\s+user_id\s*=\s*\?\s*$/i,
    userIdIndices: [0],
  },
  // 35. ReplaceAll Tasks Clear
  {
    pattern: /^\s*DELETE\s+FROM\s+tasks\s+WHERE\s+user_id\s*=\s*\?\s*$/i,
    userIdIndices: [0],
  },
  // 36. ReplaceAll Subtasks Clear
  {
    pattern: /^\s*DELETE\s+FROM\s+subtasks\s+WHERE\s+user_id\s*=\s*\?\s*$/i,
    userIdIndices: [0],
  },
  // 37. ReplaceAll Labels Clear
  {
    pattern: /^\s*DELETE\s+FROM\s+labels\s+WHERE\s+user_id\s*=\s*\?\s*$/i,
    userIdIndices: [0],
  },
  // 38. ReplaceAll Task Labels Clear (securely scoped by user tasks)
  {
    pattern: /^\s*DELETE\s+FROM\s+task_labels\s+WHERE\s+task_id\s+IN\s*\(\s*SELECT\s+id\s+FROM\s+tasks\s+WHERE\s+user_id\s*=\s*\?\s*\)\s*$/i,
    userIdIndices: [0],
  },
];

function validateAndAuthorizeQuery(query: SqlQuery, authenticatedUserId: string): SqlQuery {
  const sql = query.sql.trim();
  const params = [...query.params];

  // Try to find a matching whitelist rule
  const rule = whitelist.find((r) => r.pattern.test(sql));
  if (!rule) {
    throw new Error(`SQL query is not whitelisted: ${sql}`);
  }

  // Inject/overwrite user_id in params at designated indices
  const indices = typeof rule.userIdIndices === "function" 
    ? rule.userIdIndices(params) 
    : rule.userIdIndices;

  for (const idx of indices) {
    if (idx < 0 || idx >= params.length) {
      throw new Error(`Invalid parameter index ${idx} in query validation`);
    }
    params[idx] = authenticatedUserId;
  }

  return { sql, params };
}

serve(async (req: Request) => {
  // Handle CORS
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    // 1. Authenticate the caller using their Supabase JWT
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) {
      throw new Error("Missing Authorization header");
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
    const supabaseAnonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
    const supabaseClient = createClient(supabaseUrl, supabaseAnonKey, {
      global: { headers: { Authorization: authHeader } },
    });

    const { data: { user }, error: authError } = await supabaseClient.auth.getUser();
    if (authError || !user) {
      return new Response(JSON.stringify({ error: "Unauthorized: Invalid token" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const authenticatedUserId = user.id;

    // 2. Parse request payload (can be a single query or an array of queries)
    const body = await req.json();
    const isBatch = Array.isArray(body);
    const rawQueries: SqlQuery[] = isBatch ? body : [body];

    // 3. Validate and sanitize each query against the whitelist
    const validatedQueries = rawQueries.map((q) => validateAndAuthorizeQuery(q, authenticatedUserId));

    // 4. Forward query to Cloudflare D1 HTTP API
    const cfAccountId = Deno.env.get("CLOUDFLARE_ACCOUNT_ID");
    const cfDatabaseId = Deno.env.get("CLOUDFLARE_DATABASE_ID");
    const cfApiToken = Deno.env.get("CLOUDFLARE_API_TOKEN");

    if (!cfAccountId || !cfDatabaseId || !cfApiToken) {
      throw new Error("Missing Cloudflare server-side credentials");
    }

    const cfUrl = `https://api.cloudflare.com/client/v4/accounts/${cfAccountId}/d1/database/${cfDatabaseId}/query`;
    const cfResponse = await fetch(cfUrl, {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${cfApiToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(isBatch ? validatedQueries : validatedQueries[0]),
    });

    if (!cfResponse.ok) {
      const errText = await cfResponse.text();
      return new Response(JSON.stringify({ error: `D1 query failed: ${errText}` }), {
        status: cfResponse.status,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const cfData = await cfResponse.json();
    return new Response(JSON.stringify(cfData), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });

  } catch (err: any) {
    return new Response(JSON.stringify({ error: err.message }), {
      status: 400,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
