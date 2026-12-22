import { createHmac, timingSafeEqual } from "node:crypto";
import { sql } from "drizzle-orm";
import { parseCookies } from "better-call";
import type { Database } from "@lictory/core/domain/service";
import { platformUrl } from "@lictory/core/lib/auth-base-url";

// The Better Auth session cookie without Better Auth: its name as Better
// Auth derives it from Lictory's options (lib/auth.ts: `baseURL` is
// PLATFORM_URL, no cookie prefix or secure-cookie override), the signing
// secret lib/auth.ts hands Better Auth (`sessionCookie().secret`, so the
// two cannot differ), the signature check, and a read of the session it
// names. The collaboration service, which only verifies
// sessions, uses this instead of loading Better Auth and its plugins.
// `session-lookup.test.ts` holds name and secret to Better Auth's own.

const DEVELOPMENT_SECRET = "better-auth-secret-12345678901234567890";

const given = (value: string | undefined) => (value === "" ? undefined : value);

export function sessionCookie(
  env: Readonly<Record<string, string | undefined>> = process.env,
) {
  const secure = platformUrl(env).startsWith("https://");
  return {
    name: `${secure ? "__Secure-" : ""}better-auth.session_token`,
    // An empty value counts as unset (not trimmed), as in Better Auth, and
    // then its development secret applies, which it refuses in production.
    secret: given(env.BETTER_AUTH_SECRET) ?? DEVELOPMENT_SECRET,
  };
}

// The session token a signed cookie carries, or null when the cookie is
// missing or its signature does not match (better-call's format: the value,
// a dot and the Base64 HMAC-SHA256 of the value, 44 characters).
export function verifiedCookieToken(
  cookieHeader: string | null,
  name: string,
  secret: string,
) {
  if (!cookieHeader) return null;
  const value = parseCookies(cookieHeader).get(name);
  if (!value) return null;
  const dot = value.lastIndexOf(".");
  if (dot < 1) return null;
  const token = value.slice(0, dot);
  const signature = value.slice(dot + 1);
  if (signature.length !== 44 || !signature.endsWith("=")) return null;
  // Compared as the canonical Base64 text Better Auth wrote.
  const expected = Buffer.from(
    createHmac("sha256", secret).update(token).digest("base64"),
  );
  const given = Buffer.from(signature);
  return given.length === expected.length && timingSafeEqual(given, expected)
    ? token
    : null;
}

// The unexpired session a request's cookie names (what Better Auth's
// getSession answers about it), read with one statement and never written:
// a session due for a refresh is still valid, and the platform's next API
// request extends it. A database failure throws without the token in the
// message.
export function sessionReader(db: Database, cookie = sessionCookie()) {
  return async (headers: Headers) => {
    const token = verifiedCookieToken(
      headers.get("cookie"),
      cookie.name,
      cookie.secret,
    );
    if (!token) return null;
    let rows: { id: string; user_id: string }[];
    try {
      rows = await db.execute<{ id: string; user_id: string }>(
        sql`select id, user_id from session
             where token = ${token} and expires_at > now()`,
      );
    } catch (error) {
      const code = (error as { code?: unknown } | null)?.code;
      throw new Error(
        `The session could not be read from the database${typeof code === "string" && /^[A-Za-z0-9_]{1,32}$/.test(code) ? ` (${code})` : ""}.`,
      );
    }
    const [row] = rows;
    return row ? { session: { id: row.id, userId: row.user_id } } : null;
  };
}
