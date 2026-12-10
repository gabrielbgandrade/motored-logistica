// Importação de vendas, status, separação e despacho.
import { nowIso, type DB } from "../../db";
import { expandSale, type ExpandResult } from "../../domain/expand";
import { applyScan, isFullyPicked, normalizeCode, resolveCode } from "../../domain/scan";
import type { Channel, OrderStatus } from "../../domain/types";
import type { RawSale } from "../../lapyme/client";
import { channelFromPosName, channelFromSource, itemsFingerprint, normalizeSale, type NormalizedSale } from "../../lapyme/normalize";
import { getSetting, logEvent, logIntegration } from "../../core/audit";
import type { Ctx } from "../../core/context";
import { dbLookup, ensureProducts, productsByEan, productsBySku } from "../catalogo/service";
import type { User } from "../../core/users";

// ---------- Tipos ----------

export interface Order {
  id: number;
  sale_id: string;
  channel: Channel;
  external_id: string | null;
  shipping_id: string | null;
  logistic_type: string | null;
  buyer: string | null;
  invoice_label: string | null;
  sale_date: string | null;
  status: OrderStatus;
  status_before_problem: OrderStatus | null;
  problem_kind: string | null;
  problem_detail: string | null;
  items_fingerprint: string;
  snapshot: string;
  latest: string;
  expansion: string;
  locked_by: number | null;
  locked_until: number | null;
  picked_by: number | null;
  picked_at: string | null;
  shipped_by: number | null;
  shipped_at: string | null;
  imported_at: string;
  updated_at: string;
}

export interface PickLine {
  id: number;
  order_id: number;
  product_id: string;
  sku: string;
  ean: string | null;
  name: string;
  measure: string | null;
  brand: string | null;
  qty_required: number;
  qty_scanned: number;
  origins: string;
  position: number;
}

export const CHANNEL_LABEL: Record<Channel, string> = {
  local: "Local",
  mercadolibre: "Mercado Libre",
  tiendanube: "Tiendanube",
};

export const STATUS_LABEL: Record<OrderStatus, string> = {
  a_separar: "A separar",
  separado: "Separado",
  conferido: "Controlado",
  despachado: "Despachado",
  entregue: "Entregado",
  com_problema: "Con problema",
  archivado: "Archivado",
};

export const PROBLEM_LABEL: Record<string, string> = {
  cancelacion: "Cancelación / nota de crédito",
  divergencia: "Divergencia",
  sin_stock: "Falta de stock",
  catalogo: "Producto o kit no encontrado",
  eliminada: "Venta eliminada en La Pyme",
  otro: "Otro",
};

/** Status de "pronto" e final de cada canal. */
export function flowFor(channel: Channel): { done: OrderStatus; final: OrderStatus } {
  return channel === "local" ? { done: "conferido", final: "entregue" } : { done: "separado", final: "despachado" };
}

export class OrderError extends Error {}

// ---------- Leitura ----------

export function getOrder(db: DB, id: number): Order | null {
  return db.query<Order, [number]>("SELECT * FROM orders WHERE id = ?").get(id);
}

export function getOrderBySale(db: DB, saleId: string): Order | null {
  return db.query<Order, [string]>("SELECT * FROM orders WHERE sale_id = ?").get(saleId);
}

export function getLines(db: DB, orderId: number): PickLine[] {
  return db.query<PickLine, [number]>("SELECT * FROM pick_lines WHERE order_id = ? ORDER BY position").all(orderId);
}

export type Tab = "a_separar" | "listos" | "finalizados" | "problemas";

export const TAB_STATUSES: Record<Tab, OrderStatus[]> = {
  a_separar: ["a_separar"],
  listos: ["separado", "conferido"],
  finalizados: ["despachado", "entregue"],
  problemas: ["com_problema"],
};

export function listOrders(
  db: DB,
  tab: Tab,
  channel: Channel | null,
  q: string | null,
  limit = 200,
): (Order & { units_required: number; units_scanned: number; locked_name: string | null })[] {
  const statuses = TAB_STATUSES[tab];
  const where = [`o.status IN (${statuses.map(() => "?").join(",")})`];
  const params: (string | number)[] = [...statuses];
  if (channel) {
    where.push("o.channel = ?");
    params.push(channel);
  }
  if (q) {
    where.push("(o.external_id LIKE ? OR o.buyer LIKE ? OR o.invoice_label LIKE ? OR o.shipping_id LIKE ?)");
    const t = `%${q}%`;
    params.push(t, t, t, t);
  }
  // Finalizados: só os últimos 7 dias, mais recentes primeiro. Demais: mais antigos primeiro (fila).
  if (tab === "finalizados") where.push("o.shipped_at >= datetime('now', '-7 days')");
  const orderBy = tab === "finalizados" ? "o.shipped_at DESC" : "o.imported_at ASC";
  params.push(limit);
  return db
    .query<any, (string | number)[]>(
      `SELECT o.*, COALESCE(SUM(l.qty_required),0) AS units_required, COALESCE(SUM(l.qty_scanned),0) AS units_scanned,
         CASE WHEN o.locked_until > ${Date.now()} THEN u.name END AS locked_name
       FROM orders o LEFT JOIN pick_lines l ON l.order_id = o.id LEFT JOIN users u ON u.id = o.locked_by
       WHERE ${where.join(" AND ")} GROUP BY o.id ORDER BY ${orderBy} LIMIT ?`,
    )
    .all(...params);
}

export function tabCounts(db: DB, channel: Channel | null): Record<Tab, number> {
  const out = { a_separar: 0, listos: 0, finalizados: 0, problemas: 0 } as Record<Tab, number>;
  for (const tab of Object.keys(TAB_STATUSES) as Tab[]) {
    const st = TAB_STATUSES[tab];
    const extra = tab === "finalizados" ? " AND shipped_at >= datetime('now', '-7 days')" : "";
    const ch = channel ? " AND channel = ?" : "";
    const params: string[] = [...st, ...(channel ? [channel] : [])];
    out[tab] = db
      .query<{ n: number }, string[]>(
        `SELECT COUNT(*) AS n FROM orders WHERE status IN (${st.map(() => "?").join(",")})${extra}${ch}`,
      )
      .get(...params)!.n;
  }
  return out;
}

// ---------- Canal ----------

export function resolveChannel(db: DB, n: NormalizedSale): { channel: Channel | null; reason: string } {
  const bySource = channelFromSource(n.source);
  if (bySource) return { channel: bySource, reason: `integración ${n.source}` };

  // Ponto de venda: mapeamento salvo no Admin (pos_map), ou pelo nome do PDV.
  const posMap: Record<string, { channel: string | null; name: string | null; number: number }> = JSON.parse(
    getSetting(db, "pos_map") ?? "{}",
  );
  const entry =
    (n.pos.id && posMap[n.pos.id]) ||
    (n.pos.number !== null ? Object.values(posMap).find((p) => p.number === n.pos.number) : undefined);
  if (entry) {
    if (entry.channel === "ignorar") return { channel: null, reason: `PDV ${entry.name} ignorado` };
    const ch = (entry.channel as Channel | null) ?? channelFromPosName(entry.name);
    if (ch) return { channel: ch, reason: `PDV ${entry.name}` };
  }
  if (n.source) return { channel: null, reason: `integración no soportada (${n.source})` };
  if (!n.pos.id && n.pos.number === null) return { channel: "local", reason: "sin integración ni PDV: Local" };
  return { channel: null, reason: `PDV sin mapear (${n.pos.id ?? n.pos.number})` };
}

// ---------- Importação ----------

const publish = (ctx: Ctx, orderId: number, kind: string) => ctx.bus.publish("orders", { id: orderId, kind });

/**
 * Importa ou atualiza uma venda. Idempotente pelo id da venda.
 * Nunca escreve no La Pyme.
 */
export async function importSale(ctx: Ctx, raw: RawSale, origin: "webhook" | "sync" | "demo"): Promise<string> {
  const n = normalizeSale(raw);
  const db = ctx.db;

  if (n.deleted) {
    const existing = getOrderBySale(db, n.id);
    if (existing) markProblem(ctx, existing, "eliminada", "La venta fue eliminada o ya no está disponible en La Pyme", null);
    return "eliminada";
  }
  if (n.kind === "credit_note") return handleReversal(ctx, n, raw);
  if (n.kind === "debit_note") return "nota de débito ignorada";

  const existing = getOrderBySale(db, n.id);
  const fingerprint = itemsFingerprint(n.lines);

  if (existing) return updateExisting(ctx, existing, n, raw, fingerprint);

  const { channel, reason } = resolveChannel(db, n);
  if (!channel) {
    logIntegration(db, "info", origin, `Venta ${n.invoiceLabel ?? n.id} ignorada: ${reason}`);
    return `ignorada: ${reason}`;
  }

  await ensureProducts(
    ctx,
    n.lines.map((l) => ({ productId: l.productId, sku: l.sku })),
  );
  const exp = expandSale(n.lines, dbLookup(db), { expandKits: ctx.expandKits });
  const now = nowIso();

  const orderId = db.transaction(() => {
    // Corrida webhook x sync: outro caminho pode ter inserido no meio do await.
    const again = getOrderBySale(db, n.id);
    if (again) return again.id;
    const r = db
      .query(
        `INSERT INTO orders (sale_id, channel, external_id, shipping_id, logistic_type, buyer, invoice_label, sale_date,
           status, items_fingerprint, snapshot, latest, expansion, imported_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'a_separar', ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        n.id,
        channel,
        n.externalId,
        n.shippingId,
        n.logisticType,
        n.buyer,
        n.invoiceLabel,
        n.date,
        fingerprint,
        JSON.stringify(raw),
        JSON.stringify(raw),
        JSON.stringify({ kits: exp.kits, skipped: exp.skipped, problems: exp.problems }),
        now,
        now,
      );
    const id = Number(r.lastInsertRowid);
    insertLines(db, id, exp);
    logEvent(db, {
      orderId: id,
      action: "importada",
      to: "a_separar",
      data: { origin, channel, reason, kits: exp.kits.length, lines: exp.lines.length, skipped: exp.skipped },
    });
    return id;
  })();

  const order = getOrder(db, orderId)!;
  if (exp.problems.length) markProblem(ctx, order, "catalogo", exp.problems.join(" · "), null);
  else if (exp.lines.length === 0) markProblem(ctx, order, "catalogo", "La venta no tiene productos físicos para separar", null);

  // Nota de crédito que chegou antes da venda.
  const pending = db
    .query<{ sale_id: string }, [string, string]>(
      "SELECT sale_id FROM pending_reversals WHERE reverses_id = ? OR (external_id IS NOT NULL AND external_id = ?)",
    )
    .get(n.id, n.externalId ?? "\u0000");
  if (pending) {
    markProblem(ctx, getOrder(db, orderId)!, "cancelacion", "Nota de crédito recibida antes que la venta", null);
    db.query("DELETE FROM pending_reversals WHERE sale_id = ?").run(pending.sale_id);
  }
  publish(ctx, orderId, "importada");
  return "importada";
}

function insertLines(db: DB, orderId: number, exp: ExpandResult) {
  const ins = db.query(
    `INSERT INTO pick_lines (order_id, product_id, sku, ean, name, measure, brand, qty_required, qty_scanned, origins, position)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
  );
  exp.lines.forEach((l, i) =>
    ins.run(orderId, l.productId, l.sku, l.ean, l.name, l.measure, l.brand, l.qtyRequired, JSON.stringify(l.origins), i),
  );
}

async function updateExisting(ctx: Ctx, o: Order, n: NormalizedSale, raw: RawSale, fingerprint: string) {
  const db = ctx.db;
  // Dados de despacho podem chegar depois (envio vinculado gera sale.updated).
  db.query(
    `UPDATE orders SET latest = ?, external_id = COALESCE(?, external_id), shipping_id = COALESCE(?, shipping_id),
       logistic_type = COALESCE(?, logistic_type), buyer = COALESCE(?, buyer), invoice_label = COALESCE(?, invoice_label),
       updated_at = ? WHERE id = ?`,
  ).run(JSON.stringify(raw), n.externalId, n.shippingId, n.logisticType, n.buyer, n.invoiceLabel, nowIso(), o.id);

  if (fingerprint === o.items_fingerprint) {
    publish(ctx, o.id, "actualizada");
    return "sin cambios";
  }

  const scanned = db.query<{ n: number }, [number]>("SELECT COUNT(*) AS n FROM scans WHERE order_id = ? AND result IN ('ok','manual')").get(o.id)!.n;
  if (o.status === "a_separar" && scanned === 0) {
    await ensureProducts(ctx, n.lines.map((l) => ({ productId: l.productId, sku: l.sku })));
    const exp = expandSale(n.lines, dbLookup(db), { expandKits: ctx.expandKits });
    db.transaction(() => {
      db.query("DELETE FROM pick_lines WHERE order_id = ?").run(o.id);
      insertLines(db, o.id, exp);
      db.query("UPDATE orders SET items_fingerprint = ?, expansion = ? WHERE id = ?").run(
        fingerprint,
        JSON.stringify({ kits: exp.kits, skipped: exp.skipped, problems: exp.problems }),
        o.id,
      );
      logEvent(db, { orderId: o.id, action: "lineas_actualizadas", reason: "La venta cambió en La Pyme antes de separar" });
    })();
    if (exp.problems.length) markProblem(ctx, getOrder(db, o.id)!, "catalogo", exp.problems.join(" · "), null);
  } else {
    db.query("UPDATE orders SET items_fingerprint = ? WHERE id = ?").run(fingerprint, o.id);
    markProblem(
      ctx,
      getOrder(db, o.id)!,
      "divergencia",
      "Los productos de la venta cambiaron en La Pyme después de empezar la separación",
      null,
    );
  }
  publish(ctx, o.id, "actualizada");
  return "actualizada";
}

function handleReversal(ctx: Ctx, n: NormalizedSale, raw: RawSale): string {
  const db = ctx.db;
  let target = n.reversesSaleId ? getOrderBySale(db, n.reversesSaleId) : null;
  if (!target && n.externalId) {
    target = db
      .query<Order, [string]>("SELECT * FROM orders WHERE external_id = ? ORDER BY id DESC LIMIT 1")
      .get(n.externalId);
  }
  if (!target) {
    db.query(
      "INSERT OR IGNORE INTO pending_reversals (sale_id, reverses_id, external_id, payload, received_at) VALUES (?, ?, ?, ?, ?)",
    ).run(n.id, n.reversesSaleId, n.externalId, JSON.stringify(raw), nowIso());
    logIntegration(db, "info", "ventas", `Nota de crédito ${n.invoiceLabel ?? n.id} sin venta importada asociada (queda pendiente)`);
    return "nota de crédito pendiente";
  }
  const alreadyKnown = db
    .query<{ n: number }, [number, string]>("SELECT COUNT(*) AS n FROM events WHERE order_id = ? AND action = 'nota_credito' AND data LIKE ?")
    .get(target.id, `%${n.id}%`)!.n;
  if (alreadyKnown) return "nota de crédito ya registrada";
  logEvent(db, { orderId: target.id, action: "nota_credito", data: { credit_note_id: n.id, label: n.invoiceLabel } });
  const shipped = target.status === "despachado" || target.status === "entregue";
  markProblem(
    ctx,
    target,
    "cancelacion",
    `${n.invoiceLabel ?? "Nota de crédito"} emitida en La Pyme${shipped ? " — LA VENTA YA FUE DESPACHADA/ENTREGADA" : ""}`,
    null,
  );
  return "cancelación";
}

// ---------- Problemas ----------

/** Vai para com_problema a partir de QUALQUER status (incl. archivado/despachado). */
export function markProblem(ctx: Ctx, o: Order, kind: string, detail: string, userId: number | null) {
  const db = ctx.db;
  db.transaction(() => {
    const cur = getOrder(db, o.id)!;
    if (cur.status === "com_problema") {
      // Cancelamento tem prioridade sobre qualquer outro problema.
      const newKind = cur.problem_kind === "cancelacion" ? "cancelacion" : kind;
      const newDetail = cur.problem_detail && !cur.problem_detail.includes(detail) ? `${cur.problem_detail} · ${detail}` : detail;
      db.query("UPDATE orders SET problem_kind = ?, problem_detail = ?, updated_at = ? WHERE id = ?").run(newKind, newDetail, nowIso(), o.id);
    } else {
      db.query(
        `UPDATE orders SET status = 'com_problema', status_before_problem = ?, problem_kind = ?, problem_detail = ?,
           locked_by = NULL, locked_until = NULL, updated_at = ? WHERE id = ?`,
      ).run(cur.status, kind, detail, nowIso(), o.id);
    }
    logEvent(db, { orderId: o.id, userId, action: "problema", from: cur.status, to: "com_problema", reason: detail, data: { kind } });
  })();
  publish(ctx, o.id, "problema");
}

export type Resolution = "volver" | "reiniciar" | "archivar";

/** Saída de com_problema: só supervisor (PIN validado na rota), sempre com motivo. */
export async function resolveProblem(ctx: Ctx, orderId: number, action: Resolution, reason: string, supervisor: User, actor: User) {
  const db = ctx.db;
  const o = getOrder(db, orderId);
  if (!o || o.status !== "com_problema") throw new OrderError("La venta no está con problema");
  const before = o.status_before_problem;
  const wasShipped = before === "despachado" || before === "entregue";

  if (action === "volver") {
    if (!before || before === "com_problema") throw new OrderError("No hay estado anterior al que volver");
    if (o.problem_kind === "cancelacion" && !wasShipped)
      throw new OrderError("Venta cancelada: no puede volver a la cola. Archivala.");
    if (o.problem_kind === "catalogo") throw new OrderError("Problema de catálogo: usá «Reiniciar separación» después de corregir el producto");
    setStatus(ctx, o, before, actor.id, reason, { supervisor_id: supervisor.id, action });
  } else if (action === "reiniciar") {
    if (o.problem_kind === "cancelacion") throw new OrderError("Venta cancelada: no se puede reiniciar. Archivala.");
    if (wasShipped) throw new OrderError("La venta ya fue despachada/entregada");
    const raw = JSON.parse(o.latest) as RawSale;
    const n = normalizeSale(raw);
    await ensureProducts(ctx, n.lines.map((l) => ({ productId: l.productId, sku: l.sku })));
    const exp = expandSale(n.lines, dbLookup(db), { expandKits: ctx.expandKits });
    if (exp.problems.length) throw new OrderError(`Todavía hay problemas: ${exp.problems.join(" · ")}`);
    if (exp.lines.length === 0) throw new OrderError("La venta no tiene productos físicos");
    db.transaction(() => {
      db.query("DELETE FROM pick_lines WHERE order_id = ?").run(o.id);
      // scans antigos referenciam linhas apagadas: desvincula (o histórico fica).
      db.query("UPDATE scans SET pick_line_id = NULL WHERE order_id = ?").run(o.id);
      insertLines(db, o.id, exp);
      db.query("UPDATE orders SET items_fingerprint = ?, expansion = ?, picked_by = NULL, picked_at = NULL WHERE id = ?").run(
        itemsFingerprint(n.lines),
        JSON.stringify({ kits: exp.kits, skipped: exp.skipped, problems: exp.problems, rebuilt_at: nowIso() }),
        o.id,
      );
    })();
    setStatus(ctx, getOrder(db, o.id)!, "a_separar", actor.id, reason, { supervisor_id: supervisor.id, action });
  } else {
    setStatus(ctx, o, "archivado", actor.id, reason, { supervisor_id: supervisor.id, action });
  }
}

function setStatus(ctx: Ctx, o: Order, to: OrderStatus, userId: number | null, reason: string | null, data?: unknown) {
  ctx.db.transaction(() => {
    ctx.db
      .query(
        `UPDATE orders SET status = ?, problem_kind = CASE WHEN ? = 'com_problema' THEN problem_kind END,
           problem_detail = CASE WHEN ? = 'com_problema' THEN problem_detail END,
           status_before_problem = CASE WHEN ? = 'com_problema' THEN status_before_problem END,
           locked_by = NULL, locked_until = NULL, updated_at = ? WHERE id = ?`,
      )
      .run(to, to, to, to, nowIso(), o.id);
    logEvent(ctx.db, { orderId: o.id, userId, action: "estado", from: o.status, to, reason, data });
  })();
  publish(ctx, o.id, "estado");
}

/** Operador reporta problema (falta de estoque, divergência...). */
export function reportProblem(ctx: Ctx, orderId: number, kind: string, detail: string, user: User) {
  const o = getOrder(ctx.db, orderId);
  if (!o) throw new OrderError("Venta no encontrada");
  if (o.status === "despachado" || o.status === "entregue" || o.status === "archivado")
    throw new OrderError("La venta ya está finalizada");
  markProblem(ctx, o, kind in PROBLEM_LABEL ? kind : "otro", detail, user.id);
}

// ---------- Lock de separação (regra 8) ----------

export type LockResult = { ok: true } | { ok: false; holder: string; until: number };

export function acquireLock(ctx: Ctx, orderId: number, user: User, force = false): LockResult {
  const db = ctx.db;
  return db.transaction((): LockResult => {
    const o = db
      .query<{ locked_by: number | null; locked_until: number | null; name: string | null }, [number]>(
        "SELECT o.locked_by, o.locked_until, u.name FROM orders o LEFT JOIN users u ON u.id = o.locked_by WHERE o.id = ?",
      )
      .get(orderId);
    if (!o) throw new OrderError("Venta no encontrada");
    const now = Date.now();
    const heldByOther = o.locked_by !== null && o.locked_by !== user.id && (o.locked_until ?? 0) > now;
    if (heldByOther && !force) return { ok: false, holder: o.name ?? "otro usuario", until: o.locked_until! };
    db.query("UPDATE orders SET locked_by = ?, locked_until = ? WHERE id = ?").run(user.id, now + ctx.lockTtlMs, orderId);
    if (heldByOther && force)
      logEvent(db, { orderId, userId: user.id, action: "lock_forzado", reason: `Tomó la venta de ${o.name}` });
    else if (o.locked_by !== user.id || (o.locked_until ?? 0) <= now)
      logEvent(db, { orderId, userId: user.id, action: "separacion_iniciada" });
    return { ok: true };
  })();
}

export function releaseLock(ctx: Ctx, orderId: number, user: User) {
  ctx.db.query("UPDATE orders SET locked_by = NULL, locked_until = NULL WHERE id = ? AND locked_by = ?").run(orderId, user.id);
}

function holdsLock(o: Order, user: User) {
  return o.locked_by === user.id && (o.locked_until ?? 0) > Date.now();
}

// ---------- Leitura de código (regras 4 e 5) ----------

export type ScanOutcome =
  | { kind: "ok"; line: PickLine; matchedBy: "ean" | "sku"; allComplete: boolean }
  | { kind: "error"; code: string; error: "unknown_code" | "ambiguous" | "not_in_order" | "over_quantity" | "lock" | "status"; message: string; productName?: string };

export function scanCode(ctx: Ctx, orderId: number, rawCode: string, user: User): ScanOutcome {
  const db = ctx.db;
  const code = normalizeCode(rawCode).slice(0, 128);
  return db.transaction((): ScanOutcome => {
    const o = getOrder(db, orderId);
    if (!o) throw new OrderError("Venta no encontrada");
    const record = (result: string, productId: string | null, lineId: number | null, matchedBy: string | null) =>
      db
        .query(
          "INSERT INTO scans (order_id, code, product_id, pick_line_id, result, matched_by, user_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .run(orderId, code || "(vacío)", productId, lineId, result, matchedBy, user.id, nowIso());

    if (o.status !== "a_separar") {
      record("status", null, null, null);
      return { kind: "error", code, error: "status", message: `La venta está «${STATUS_LABEL[o.status]}». No se puede separar.` };
    }
    if (!holdsLock(o, user)) {
      record("lock", null, null, null);
      return { kind: "error", code, error: "lock", message: "Perdiste el control de esta venta (otro usuario o tiempo vencido). Volvé a abrirla." };
    }
    db.query("UPDATE orders SET locked_until = ? WHERE id = ?").run(Date.now() + ctx.lockTtlMs, orderId);

    const lines = getLines(db, orderId);
    // Resolve no catálogo e também nas linhas da venda (snapshot), caso o cache tenha mudado.
    const res = resolveCode(code, {
      byEan: (c) => [...productsByEan(db, c), ...lines.filter((l) => l.ean === c).map(asResolvable)],
      bySku: (c) => [...productsBySku(db, c), ...lines.filter((l) => l.sku.toUpperCase() === c.toUpperCase()).map(asResolvable)],
    });
    if (res.kind === "unknown") {
      record("unknown_code", null, null, null);
      return { kind: "error", code, error: "unknown_code", message: "Código desconocido: no corresponde a ningún producto." };
    }
    if (res.kind === "ambiguous") {
      record("ambiguous", null, null, res.matchedBy);
      return {
        kind: "error",
        code,
        error: "ambiguous",
        message: `Código ambiguo: ${res.products.length} productos con el mismo ${res.matchedBy.toUpperCase()}. Corregir en La Pyme.`,
      };
    }
    const r = applyScan(
      lines.map((l) => ({ id: l.id, productId: l.product_id, qtyRequired: l.qty_required, qtyScanned: l.qty_scanned })),
      res.product.id,
    );
    const productName = String((res.product as { name?: string }).name ?? res.product.sku);
    if (r.kind === "not_in_order") {
      record("not_in_order", res.product.id, null, res.matchedBy);
      return { kind: "error", code, error: "not_in_order", message: "Este producto NO pertenece a la venta.", productName };
    }
    if (r.kind === "over_quantity") {
      record("over_quantity", res.product.id, r.lineId, res.matchedBy);
      return {
        kind: "error",
        code,
        error: "over_quantity",
        message: `Este producto ya está completo (${r.qtyRequired} de ${r.qtyRequired}). Esta unidad sobra.`,
        productName,
      };
    }
    db.query("UPDATE pick_lines SET qty_scanned = ? WHERE id = ?").run(r.qtyScanned, r.lineId);
    record("ok", res.product.id, r.lineId, res.matchedBy);
    const line = db.query<PickLine, [number]>("SELECT * FROM pick_lines WHERE id = ?").get(r.lineId)!;
    return { kind: "ok", line, matchedBy: res.matchedBy, allComplete: r.allComplete };
  })();
}

const asResolvable = (l: PickLine) => ({ id: l.product_id, sku: l.sku, ean: l.ean, name: l.name });

/** Liberação manual de 1 unidade (ex.: produto sem etiqueta). Exige supervisor + motivo (regra 7). */
export function manualRelease(ctx: Ctx, orderId: number, lineId: number, reason: string, supervisor: User, user: User) {
  const db = ctx.db;
  db.transaction(() => {
    const o = getOrder(db, orderId);
    if (!o || o.status !== "a_separar") throw new OrderError("La venta no está para separar");
    if (!holdsLock(o, user)) throw new OrderError("No tenés el control de esta venta");
    const line = db.query<PickLine, [number, number]>("SELECT * FROM pick_lines WHERE id = ? AND order_id = ?").get(lineId, orderId);
    if (!line) throw new OrderError("Línea no encontrada");
    if (line.qty_scanned >= line.qty_required) throw new OrderError("La línea ya está completa");
    db.query("UPDATE pick_lines SET qty_scanned = qty_scanned + 1 WHERE id = ?").run(lineId);
    db.query(
      "INSERT INTO scans (order_id, code, product_id, pick_line_id, result, matched_by, user_id, created_at) VALUES (?, ?, ?, ?, 'manual', 'manual', ?, ?)",
    ).run(orderId, `MANUAL:${line.sku}`, line.product_id, lineId, user.id, nowIso());
    logEvent(db, {
      orderId,
      userId: user.id,
      action: "liberacion_manual",
      reason,
      data: { supervisor_id: supervisor.id, supervisor: supervisor.name, sku: line.sku, line_id: lineId },
    });
  })();
  publish(ctx, orderId, "scan");
}

// ---------- Transições ----------

/** Separado (ML/TN) ou Conferido (Local). Só com TODAS as linhas completas. */
export function completePicking(ctx: Ctx, orderId: number, user: User) {
  const db = ctx.db;
  const o = getOrder(db, orderId);
  if (!o) throw new OrderError("Venta no encontrada");
  if (o.status !== "a_separar") throw new OrderError(`La venta está «${STATUS_LABEL[o.status]}»`);
  if (!holdsLock(o, user)) throw new OrderError("No tenés el control de esta venta");
  const lines = getLines(db, orderId);
  if (!isFullyPicked(lines.map((l) => ({ qtyRequired: l.qty_required, qtyScanned: l.qty_scanned }))))
    throw new OrderError("Faltan unidades por separar");
  const to = flowFor(o.channel).done;
  db.transaction(() => {
    const changed = db
      .query("UPDATE orders SET status = ?, picked_by = ?, picked_at = ?, locked_by = NULL, locked_until = NULL, updated_at = ? WHERE id = ? AND status = 'a_separar'")
      .run(to, user.id, nowIso(), nowIso(), orderId).changes;
    if (!changed) throw new OrderError("La venta cambió de estado");
    logEvent(db, { orderId, userId: user.id, action: "estado", from: "a_separar", to });
  })();
  publish(ctx, orderId, "estado");
  return to;
}

/** Despachado (ML/TN) ou Entregado (Local). Venda com problema NUNCA passa daqui. */
export function dispatch(ctx: Ctx, orderId: number, user: User) {
  const db = ctx.db;
  const o = getOrder(db, orderId);
  if (!o) throw new OrderError("Venta no encontrada");
  const flow = flowFor(o.channel);
  if (o.status !== flow.done) throw new OrderError(`La venta está «${STATUS_LABEL[o.status]}»: no se puede despachar`);
  db.transaction(() => {
    // Condição no UPDATE: se um cancelamento chegou no meio, nada muda.
    const changed = db
      .query("UPDATE orders SET status = ?, shipped_by = ?, shipped_at = ?, updated_at = ? WHERE id = ? AND status = ?")
      .run(flow.final, user.id, nowIso(), nowIso(), orderId, flow.done).changes;
    if (!changed) throw new OrderError("La venta cambió de estado. Revisala.");
    logEvent(db, { orderId, userId: user.id, action: "estado", from: flow.done, to: flow.final });
  })();
  publish(ctx, orderId, "estado");
  return flow.final;
}

// ---------- Histórico ----------

export interface TimelineItem {
  at: string;
  kind: "event" | "scan";
  user: string | null;
  text: string;
  tone: "ok" | "error" | "info" | "warn";
  detail?: string | null;
}

export function timeline(db: DB, orderId: number): TimelineItem[] {
  const events = db
    .query<any, [number]>(
      "SELECT e.*, u.name AS user_name FROM events e LEFT JOIN users u ON u.id = e.user_id WHERE e.order_id = ? ORDER BY e.id",
    )
    .all(orderId);
  const scans = db
    .query<any, [number]>(
      `SELECT s.*, u.name AS user_name, l.name AS line_name, p.name AS product_name FROM scans s
       LEFT JOIN users u ON u.id = s.user_id LEFT JOIN pick_lines l ON l.id = s.pick_line_id
       LEFT JOIN products_cache p ON p.id = s.product_id WHERE s.order_id = ? ORDER BY s.id`,
    )
    .all(orderId);
  const items: TimelineItem[] = [
    ...events.map((e): TimelineItem => {
      const label =
        e.action === "estado" || e.action === "problema"
          ? `${STATUS_LABEL[e.from_status as OrderStatus] ?? e.from_status ?? "—"} → ${STATUS_LABEL[e.to_status as OrderStatus] ?? e.to_status}`
          : EVENT_LABEL[e.action] ?? e.action;
      return {
        at: e.created_at,
        kind: "event",
        user: e.user_name ?? (e.user_id ? `#${e.user_id}` : "Sistema"),
        text: label,
        tone: e.action === "problema" || e.action === "nota_credito" ? "error" : e.action === "liberacion_manual" || e.action === "lock_forzado" ? "warn" : "info",
        detail: [e.reason, e.data && e.action !== "estado" ? e.data : null].filter(Boolean).join(" · ") || null,
      };
    }),
    ...scans.map(
      (s): TimelineItem => ({
        at: s.created_at,
        kind: "scan",
        user: s.user_name,
        text: `${SCAN_LABEL[s.result] ?? s.result}: ${s.code}`,
        tone: s.result === "ok" ? "ok" : s.result === "manual" ? "warn" : "error",
        detail: s.line_name ?? s.product_name ?? null,
      }),
    ),
  ];
  return items.sort((a, b) => a.at.localeCompare(b.at));
}

const EVENT_LABEL: Record<string, string> = {
  importada: "Venta importada",
  lineas_actualizadas: "Productos actualizados desde La Pyme",
  nota_credito: "Nota de crédito recibida",
  separacion_iniciada: "Separación iniciada",
  lock_forzado: "Control de la venta tomado por la fuerza",
  liberacion_manual: "Liberación manual (supervisor)",
};

const SCAN_LABEL: Record<string, string> = {
  ok: "Lectura OK",
  manual: "Unidad liberada manualmente",
  unknown_code: "Código desconocido",
  ambiguous: "Código ambiguo",
  not_in_order: "Producto que no es de la venta",
  over_quantity: "Unidad de más",
  lock: "Lectura sin control de la venta",
  status: "Lectura con la venta en otro estado",
};
