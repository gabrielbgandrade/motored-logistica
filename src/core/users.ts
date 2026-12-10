import { nowIso, type DB } from "../db";
import { logEvent } from "./audit";

export type Role = "operador" | "supervisor" | "admin";
export const ROLES: Role[] = ["operador", "supervisor", "admin"];

export interface User {
  id: number;
  name: string;
  login: string;
  role: Role;
  active: number;
  has_pin: number;
}

const USER_COLS = "id, name, login, role, active, (pin_hash IS NOT NULL) AS has_pin";

export function getUser(db: DB, id: number): User | null {
  return db.query<User, [number]>(`SELECT ${USER_COLS} FROM users WHERE id = ?`).get(id);
}

export function listUsers(db: DB): User[] {
  return db.query<User, []>(`SELECT ${USER_COLS} FROM users ORDER BY active DESC, name`).all();
}

export async function verifyLogin(db: DB, login: string, password: string): Promise<User | null> {
  const row = db
    .query<User & { password_hash: string }, [string]>(`SELECT ${USER_COLS}, password_hash FROM users WHERE login = ?`)
    .get(login.trim());
  // Sempre roda um verify para não revelar por tempo se o usuário existe.
  const hash = row?.password_hash ?? "$argon2id$v=19$m=65536,t=2,p=1$c29tZXNhbHQ$RdescudvJCsgt3ub+b+dWRWJTmaaJObG";
  const ok = await Bun.password.verify(password, hash).catch(() => false);
  if (!row || !ok || !row.active) return null;
  const { password_hash: _, ...user } = row;
  return user;
}

export const validPin = (pin: string) => /^\d{4,8}$/.test(pin);

/** Verifica o PIN contra todos os supervisores/admins ativos. Devolve quem autorizou. */
export async function verifySupervisorPin(db: DB, pin: string): Promise<User | null> {
  if (!validPin(pin)) return null;
  const rows = db
    .query<User & { pin_hash: string }, []>(
      `SELECT ${USER_COLS}, pin_hash FROM users WHERE active = 1 AND role IN ('supervisor','admin') AND pin_hash IS NOT NULL`,
    )
    .all();
  for (const r of rows) {
    if (await Bun.password.verify(pin, r.pin_hash).catch(() => false)) {
      const { pin_hash: _, ...user } = r;
      return user;
    }
  }
  return null;
}

export async function createUser(
  db: DB,
  input: { name: string; login: string; password: string; role: Role; pin?: string | null },
  actorId: number | null,
): Promise<number> {
  const passwordHash = await Bun.password.hash(input.password);
  const pinHash = input.pin ? await Bun.password.hash(input.pin) : null;
  const r = db
    .query("INSERT INTO users (name, login, password_hash, pin_hash, role, active, created_at) VALUES (?, ?, ?, ?, ?, 1, ?)")
    .run(input.name.trim(), input.login.trim(), passwordHash, pinHash, input.role, nowIso());
  const id = Number(r.lastInsertRowid);
  logEvent(db, { userId: actorId, action: "usuario_creado", data: { id, login: input.login, role: input.role } });
  return id;
}

export async function updateUser(
  db: DB,
  id: number,
  input: { name?: string; role?: Role; active?: boolean; password?: string; pin?: string | null },
  actorId: number,
) {
  if (input.name !== undefined) db.query("UPDATE users SET name = ? WHERE id = ?").run(input.name.trim(), id);
  if (input.role !== undefined) db.query("UPDATE users SET role = ? WHERE id = ?").run(input.role, id);
  if (input.active !== undefined) {
    db.query("UPDATE users SET active = ? WHERE id = ?").run(input.active ? 1 : 0, id);
    if (!input.active) db.query("DELETE FROM sessions WHERE user_id = ?").run(id);
  }
  if (input.password) {
    db.query("UPDATE users SET password_hash = ? WHERE id = ?").run(await Bun.password.hash(input.password), id);
    db.query("DELETE FROM sessions WHERE user_id = ?").run(id);
  }
  if (input.pin) db.query("UPDATE users SET pin_hash = ? WHERE id = ?").run(await Bun.password.hash(input.pin), id);
  if (input.pin === null) db.query("UPDATE users SET pin_hash = NULL WHERE id = ?").run(id);
  logEvent(db, {
    userId: actorId,
    action: "usuario_modificado",
    data: {
      id,
      name: input.name,
      role: input.role,
      active: input.active,
      password: input.password ? "cambiada" : undefined,
      pin: input.pin ? "cambiado" : input.pin === null ? "eliminado" : undefined,
    },
  });
}

/** Primeira execução: cria o admin a partir de ADMIN_USER / ADMIN_PASSWORD. */
export async function seedAdmin(db: DB, login: string, password: string) {
  const count = db.query<{ n: number }, []>("SELECT COUNT(*) AS n FROM users").get()!.n;
  if (count > 0) return;
  if (!login || !password) {
    console.warn("[seed] No hay usuarios y faltan ADMIN_USER / ADMIN_PASSWORD: no se creó el admin.");
    return;
  }
  if (password.length < 8) {
    console.warn("[seed] ADMIN_PASSWORD debe tener al menos 8 caracteres: no se creó el admin.");
    return;
  }
  await createUser(db, { name: "Administrador", login, password, role: "admin" }, null);
  console.log(`[seed] Usuario admin "${login}" creado. Configurá su PIN de supervisor en Admin > Usuarios.`);
}
