import { nowIso, type DB } from "../db";

export interface EventInput {
  orderId?: number | null;
  userId?: number | null;
  action: string;
  from?: string | null;
  to?: string | null;
  reason?: string | null;
  data?: unknown;
}

/** Log de auditoria append-only (UPDATE/DELETE bloqueados por trigger). */
export function logEvent(db: DB, e: EventInput) {
  db.query(
    `INSERT INTO events (order_id, user_id, action, from_status, to_status, reason, data, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    e.orderId ?? null,
    e.userId ?? null,
    e.action,
    e.from ?? null,
    e.to ?? null,
    e.reason ?? null,
    e.data === undefined ? null : JSON.stringify(e.data),
    nowIso(),
  );
}

export function logIntegration(db: DB, level: "info" | "error", source: string, message: string) {
  db.query("INSERT INTO integration_log (level, source, message, created_at) VALUES (?, ?, ?, ?)").run(
    level,
    source,
    message.slice(0, 2000),
    nowIso(),
  );
  db.query("DELETE FROM integration_log WHERE id <= (SELECT MAX(id) - 1000 FROM integration_log)").run();
  if (level === "error") console.error(`[${source}] ${message}`);
}

export function getSetting(db: DB, key: string): string | null {
  return db.query<{ value: string }, [string]>("SELECT value FROM settings WHERE key = ?").get(key)?.value ?? null;
}

export function setSetting(db: DB, key: string, value: string) {
  db.query("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(
    key,
    value,
  );
}
