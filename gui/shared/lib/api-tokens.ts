import { getSupabase, requireUserId } from "@/features/auth/lib/supabase"

/** A stored personal API token (never contains the plaintext secret). */
export interface ApiToken {
  id: string
  name: string
  tokenPrefix: string
  createdAt: string
  lastUsedAt: string | null
}

/** Base URL of the deployed agent CRUD Edge Function. */
export function agentApiBaseUrl(): string {
  const url =
    (import.meta.env.VITE_SUPABASE_URL as string | undefined) ??
    (import.meta.env.NEXT_PUBLIC_SUPABASE_URL as string | undefined) ??
    ""
  return url ? `${url.replace(/\/$/, "")}/functions/v1/agent-api` : ""
}

/** SHA-256 hex digest, matching the hashing done inside the Edge Function. */
async function sha256Hex(input: string): Promise<string> {
  const data = new TextEncoder().encode(input)
  const digest = await crypto.subtle.digest("SHA-256", data)
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("")
}

/** Generate a cryptographically random opaque token like `tm_<48 hex>`. */
function generateSecret(): string {
  const bytes = new Uint8Array(24)
  crypto.getRandomValues(bytes)
  const hex = Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("")
  return `tm_${hex}`
}

/** List the current user's tokens (metadata only). */
export async function listApiTokens(): Promise<ApiToken[]> {
  const supabase = await getSupabase()
  const { data, error } = await supabase
    .from("api_tokens")
    .select("id, name, token_prefix, created_at, last_used_at")
    .order("created_at", { ascending: false })
  if (error) throw new Error(error.message)
  return (data ?? []).map((r) => ({
    id: r.id as string,
    name: r.name as string,
    tokenPrefix: r.token_prefix as string,
    createdAt: r.created_at as string,
    lastUsedAt: (r.last_used_at as string | null) ?? null,
  }))
}

/**
 * Create a new token. Returns the one-time plaintext secret alongside the
 * stored metadata — the secret is never retrievable again.
 */
export async function createApiToken(
  name: string,
): Promise<{ token: ApiToken; secret: string }> {
  const userId = await requireUserId()
  const secret = generateSecret()
  const tokenHash = await sha256Hex(secret)
  const tokenPrefix = secret.slice(0, 11) // tm_ + 8 chars

  const supabase = await getSupabase()
  const { data, error } = await supabase
    .from("api_tokens")
    .insert({
      user_id: userId,
      name: name.trim() || "Agent token",
      token_hash: tokenHash,
      token_prefix: tokenPrefix,
    })
    .select("id, name, token_prefix, created_at, last_used_at")
    .single()
  if (error) throw new Error(error.message)

  return {
    secret,
    token: {
      id: data.id as string,
      name: data.name as string,
      tokenPrefix: data.token_prefix as string,
      createdAt: data.created_at as string,
      lastUsedAt: null,
    },
  }
}

/** Revoke (delete) a token by id. */
export async function revokeApiToken(id: string): Promise<void> {
  const supabase = await getSupabase()
  const { error } = await supabase.from("api_tokens").delete().eq("id", id)
  if (error) throw new Error(error.message)
}
