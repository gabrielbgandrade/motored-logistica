// Cache local do catálogo do La Pyme (products_cache).
import { nowIso, type DB } from "../../db";
import type { ProductLookup } from "../../domain/expand";
import type { ProductInfo } from "../../domain/types";
import type { RawProduct } from "../../lapyme/client";
import { normalizeProduct } from "../../lapyme/normalize";
import { logIntegration, setSetting } from "../../core/audit";
import type { Ctx } from "../../core/context";

interface Row {
  id: string;
  sku: string;
  ean: string | null;
  name: string;
  measure: string | null;
  brand: string | null;
  product_type: string;
  components: string;
  is_active: number;
}

const toInfo = (r: Row): ProductInfo => ({
  id: r.id,
  sku: r.sku,
  ean: r.ean,
  name: r.name,
  measure: r.measure,
  brand: r.brand,
  productType: r.product_type as ProductInfo["productType"],
  components: JSON.parse(r.components),
  isActive: !!r.is_active,
});

export function upsertRawProduct(db: DB, raw: RawProduct) {
  const p = normalizeProduct(raw);
  if (!p.id || !p.sku) return;
  db.query(
    `INSERT INTO products_cache (id, sku, ean, name, measure, brand, product_type, is_combo, components, is_active, lapyme_updated_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET sku=excluded.sku, ean=excluded.ean, name=excluded.name, measure=excluded.measure,
       brand=excluded.brand, product_type=excluded.product_type, is_combo=excluded.is_combo, components=excluded.components,
       is_active=excluded.is_active, lapyme_updated_at=excluded.lapyme_updated_at, updated_at=excluded.updated_at`,
  ).run(
    p.id,
    p.sku,
    p.ean,
    p.name,
    p.measure,
    p.brand,
    p.productType,
    p.productType === "combo" || p.productType === "kit" ? 1 : 0,
    JSON.stringify(p.components),
    p.isActive ? 1 : 0,
    typeof raw.updated_at === "string" ? raw.updated_at : null,
    nowIso(),
  );
}

export function markProductDeleted(db: DB, id: string) {
  db.query("UPDATE products_cache SET is_active = 0, updated_at = ? WHERE id = ?").run(nowIso(), id);
}

export function productById(db: DB, id: string): ProductInfo | undefined {
  const r = db.query<Row, [string]>("SELECT * FROM products_cache WHERE id = ?").get(id);
  return r ? toInfo(r) : undefined;
}

export function productsBySku(db: DB, sku: string): ProductInfo[] {
  return db.query<Row, [string]>("SELECT * FROM products_cache WHERE sku = ? COLLATE NOCASE").all(sku).map(toInfo);
}

export function productsByEan(db: DB, ean: string): ProductInfo[] {
  return db.query<Row, [string]>("SELECT * FROM products_cache WHERE ean = ?").all(ean).map(toInfo);
}

export const dbLookup =
  (db: DB): ProductLookup =>
  ({ productId, sku }) => {
    if (productId) {
      const p = productById(db, productId);
      if (p) return p;
    }
    if (sku) {
      const list = productsBySku(db, sku);
      // SKU ambíguo: nunca adivinhar.
      if (list.length === 1) return list[0];
    }
    return undefined;
  };

/**
 * Garante que os produtos referenciados (e os componentes de combos/kits, recursivamente)
 * estejam no cache, buscando no La Pyme o que faltar.
 */
export async function ensureProducts(ctx: Ctx, refs: { productId: string | null; sku: string | null }[]) {
  let pending = refs;
  for (let depth = 0; depth < 4 && pending.length; depth++) {
    const lookup = dbLookup(ctx.db);
    const missingIds = new Set<string>();
    const missingSkus = new Set<string>();
    for (const r of pending) {
      if (lookup(r)) continue;
      if (r.productId) missingIds.add(r.productId);
      else if (r.sku) missingSkus.add(r.sku);
    }
    const ids = [...missingIds];
    const skus = [...missingSkus];
    for (let i = 0; i < Math.max(ids.length, skus.length); i += 100) {
      const page = await ctx.api.listProducts({ ids: ids.slice(i, i + 100), skus: skus.slice(i, i + 100) });
      for (const raw of page.data) upsertRawProduct(ctx.db, raw);
    }
    // Ids que a listagem não devolveu: tenta o detalhe.
    for (const id of ids) {
      if (!productById(ctx.db, id)) {
        const raw = await ctx.api.getProduct(id);
        if (raw) upsertRawProduct(ctx.db, raw);
      }
    }
    // Próximo nível: componentes dos bundles envolvidos.
    const next: typeof refs = [];
    const lk = dbLookup(ctx.db);
    for (const r of pending) {
      const p = lk(r);
      if (p && p.components.length) for (const c of p.components) next.push({ productId: c.product_id, sku: c.sku });
    }
    pending = next;
  }
}

let productSyncRunning = false;

/** Sync completo do catálogo (paginado). */
export async function syncAllProducts(ctx: Ctx): Promise<number> {
  if (productSyncRunning) return 0;
  productSyncRunning = true;
  let n = 0;
  try {
    let cursor: string | null = null;
    do {
      const page = await ctx.api.listProducts({ cursor });
      ctx.db.transaction(() => {
        for (const raw of page.data) upsertRawProduct(ctx.db, raw);
      })();
      n += page.data.length;
      cursor = page.has_more ? page.next_cursor : null;
    } while (cursor);
    setSetting(ctx.db, "last_product_sync_at", nowIso());
    setSetting(ctx.db, "last_product_sync_result", `ok: ${n} productos`);
    logIntegration(ctx.db, "info", "products", `Sync de productos: ${n}`);
    return n;
  } catch (err) {
    setSetting(ctx.db, "last_product_sync_result", `error: ${(err as Error).message}`);
    logIntegration(ctx.db, "error", "products", `Sync de productos falló: ${(err as Error).message}`);
    throw err;
  } finally {
    productSyncRunning = false;
  }
}

export function searchProducts(db: DB, q: string, limit = 60): ProductInfo[] {
  const term = `%${q.trim()}%`;
  return db
    .query<Row, [string, string, string, number]>(
      `SELECT * FROM products_cache WHERE is_active = 1 AND product_type IN ('product','kit')
       AND (name LIKE ? OR sku LIKE ? OR ean LIKE ?) ORDER BY name LIMIT ?`,
    )
    .all(term, term, term, limit)
    .map(toInfo);
}

export function productCount(db: DB): number {
  return db.query<{ n: number }, []>("SELECT COUNT(*) AS n FROM products_cache").get()!.n;
}
