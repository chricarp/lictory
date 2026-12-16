import { createHmac, timingSafeEqual } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import type { BetterAuthOptions } from "better-auth";
import { parseCookies } from "better-call";
import { db } from "@lictory/core/db";
import * as s from "@lictory/core/db/schema";
import { auth } from "@lictory/core/lib/auth";

// The signed-in session of a request, for the API's own routes. It answers
// exactly what `auth.api.getSession({ headers })` answers, at a fraction of
// the cost: Better Auth runs its whole endpoint pipeline per call (context,
// hooks, a Web Crypto key import and verification, the adapter's query
// builder), about 3 to 4.5 ms of JavaScript per authenticated request. Here
// the signed cookie is checked with node:crypto and the session is read with
// one prepared statement. Nothing is cached: a revoked or expired session, a
// deactivated account (its sessions are deleted) and a changed profile take
// effect on the next request, as before.
//
// Better Auth keeps the cases that write: a session past its refresh age is
// extended, and an expired one is deleted, by delegating to getSession.
// `session-lookup.test.ts` holds the two paths to the same answers.

export type SessionUser = typeof s.user.$inferSelect;
export type RequestSession = {
  session: { id: string; token: string; userId: string; expiresAt: Date };
  user: SessionUser;
};

type AuthContext = Awaited<typeof auth.$context>;
let context: Promise<AuthContext> | undefined;
const sessionOptions = (ctx: AuthContext) =>
  (ctx.options as BetterAuthOptions).session;

const lookup = db
  .select({
    id: s.session.id,
    token: s.session.token,
    userId: s.session.userId,
    expiresAt: s.session.expiresAt,
    user: s.user,
  })
  .from(s.session)
  .innerJoin(s.user, eq(s.user.id, s.session.userId))
  .where(eq(s.session.token, sql.placeholder("token")))
  .limit(1)
  .prepare("session_lookup");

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

// Drizzle's error message prints the statement's parameters, here the
// session token, and an unhandled error's message reaches the logs. A failed
// read keeps the driver's error code and nothing else.
export class SessionReadError extends Error {
  readonly code: string | undefined;
  constructor(code: string | undefined) {
    super(
      code
        ? `The session could not be read from the database (${code}).`
        : "The session could not be read from the database.",
    );
    this.name = "SessionReadError";
    this.code = code;
  }
}

function errorCode(error: unknown): string | undefined {
  for (
    let current = error, depth = 0;
    current instanceof Error && depth < 4;
    current = current.cause, depth += 1
  ) {
    const code = (current as { code?: unknown }).code;
    if (typeof code === "string" && /^[A-Za-z0-9_]{1,32}$/.test(code))
      return code;
  }
  return undefined;
}

export async function readWithoutParameters<T>(
  read: () => Promise<T>,
): Promise<T> {
  try {
    return await read();
  } catch (error) {
    throw new SessionReadError(errorCode(error));
  }
}

async function viaBetterAuth(headers: Headers) {
  return (await auth.api.getSession({ headers })) as RequestSession | null;
}

export async function requestSession(
  headers: Headers,
  now = Date.now(),
): Promise<RequestSession | null> {
  const ctx = await (context ??= auth.$context);
  // Better Auth's cookie cache would answer from the cookie; it is off.
  if (sessionOptions(ctx)?.cookieCache?.enabled) return viaBetterAuth(headers);
  const token = verifiedCookieToken(
    headers.get("cookie"),
    ctx.authCookies.sessionToken.name,
    ctx.secret,
  );
  if (!token) return null;
  const [row] = await readWithoutParameters(() => lookup.execute({ token }));
  if (!row) return null;
  const expiresAt = row.expiresAt.getTime();
  const { expiresIn, updateAge } = ctx.sessionConfig;
  if (
    // Expired: Better Auth deletes it and answers null.
    expiresAt < now ||
    // Due for a refresh (once a day by default): Better Auth extends it.
    (!sessionOptions(ctx)?.disableSessionRefresh &&
      expiresAt - expiresIn * 1000 + updateAge * 1000 <= now)
  )
    return viaBetterAuth(headers);
  const { user, ...session } = row;
  return { session, user };
}

export async function requestUser(headers: Headers) {
  return (await requestSession(headers))?.user ?? null;
}
