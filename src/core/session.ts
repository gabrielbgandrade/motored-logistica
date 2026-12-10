// Sessões no servidor (cookie assinado com SESSION_SECRET), CSRF por sessão e rate limit de login.
import type { Context, MiddlewareHandler } from "hono";
import { deleteCookie, getSignedCookie, setSignedCookie } from "hono/cookie";
import { timingSafeEqual } from "node:crypto";
import { config } from "../config";
import type { DB } from "../db";
import { getUser, type Role, type User } from "./users";

const COOKIE = "mlsid";
const SESSION_TTL_MS = 12 * 3600_000; // um turno

export type Env = {
  Variables: { user: User; csrf: string; module?: string };
  Bindings: { ip?: string };
};

const randomToken = () => Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url");

export async function createSession(c: Context, db: DB, userId: number) {
  const id = randomToken();
  const now = Date.now();
  db.query("INSERT INTO sessions (id, user_id, csrf_token, expires_at, created_at) VALUES (?, ?, ?, ?, ?)").run(
    id,
    userId,
    randomToken(),
    now + SESSION_TTL_MS,
    now,
  );
  db.query("DELETE FROM sessions WHERE expires_at < ?").run(now);
  await setSignedCookie(c, COOKIE, id, config.sessionSecret, {
    httpOnly: true,
    secure: config.cookieSecure,
    sameSite: "Lax",
    path: "/",
    maxAge: SESSION_TTL_MS / 1000,
  });
}

export async function destroySession(c: Context, db: DB) {
  const id = await getSignedCookie(c, config.sessionSecret, COOKIE);
  if (id) db.query("DELETE FROM sessions WHERE id = ?").run(id);
  deleteCookie(c, COOKIE, { path: "/", secure: config.cookieSecure });
}

/** Carrega a sessão; sem sessão válida, manda para /login. */
export function requireAuth(db: DB): MiddlewareHandler<Env> {
  return async (c, next) => {
    const id = await getSignedCookie(c, config.sessionSecret, COOKIE);
    const s = id
      ? db
          .query<{ user_id: number; csrf_token: string; expires_at: number }, [string]>(
            "SELECT user_id, csrf_token, expires_at FROM sessions WHERE id = ?",
          )
          .get(id)
      : null;
    const user = s && s.expires_at > Date.now() ? getUser(db, s.user_id) : null;
    if (!s || !user || !user.active) {
      if (c.req.header("HX-Request")) {
        c.header("HX-Redirect", "/login");
        return c.body(null, 401);
      }
      return c.redirect("/login");
    }
    // Renova a sessão ativa (desliza a expiração).
    if (s.expires_at - Date.now() < SESSION_TTL_MS / 2)
      db.query("UPDATE sessions SET expires_at = ? WHERE id = ?").run(Date.now() + SESSION_TTL_MS, id!);
    c.set("user", user);
    c.set("csrf", s.csrf_token);
    await next();
  };
}

/** CSRF: todo POST autenticado precisa do token da sessão (header do htmx ou campo do form). */
export function requireCsrf(): MiddlewareHandler<Env> {
  return async (c, next) => {
    if (c.req.method !== "GET" && c.req.method !== "HEAD") {
      let token = c.req.header("X-CSRF-Token") ?? "";
      if (!token) {
        const ct = c.req.header("Content-Type") ?? "";
        if (ct.includes("form")) {
          const body = await c.req.parseBody();
          token = typeof body._csrf === "string" ? body._csrf : "";
        }
      }
      const expected = c.get("csrf");
      const ok = token.length === expected.length && timingSafeEqual(Buffer.from(token), Buffer.from(expected));
      if (!ok) return c.text("CSRF inválido. Recargá la página.", 403);
    }
    await next();
  };
}

export function requireRole(...roles: Role[]): MiddlewareHandler<Env> {
  return async (c, next) => {
    if (!roles.includes(c.get("user").role)) return c.text("No autorizado", 403);
    await next();
  };
}

// ---------- Rate limit simples de login (em memória) ----------

const WINDOW_MS = 15 * 60_000;
const MAX_FAILS = 5;
const fails = new Map<string, { count: number; first: number }>();

export function loginBlocked(key: string): number {
  const f = fails.get(key);
  if (!f) return 0;
  if (Date.now() - f.first > WINDOW_MS) {
    fails.delete(key);
    return 0;
  }
  return f.count >= MAX_FAILS ? Math.ceil((f.first + WINDOW_MS - Date.now()) / 60_000) : 0;
}

export function loginFailed(key: string) {
  const f = fails.get(key);
  if (!f || Date.now() - f.first > WINDOW_MS) fails.set(key, { count: 1, first: Date.now() });
  else f.count++;
}

export function loginSucceeded(key: string) {
  fails.delete(key);
}

// Mesmo limite para PIN de supervisor (por usuário logado): evita força bruta de PIN.
export const pinBlocked = (userId: number) => loginBlocked(`pin:${userId}`);
export const pinFailed = (userId: number) => loginFailed(`pin:${userId}`);
export const pinSucceeded = (userId: number) => loginSucceeded(`pin:${userId}`);
