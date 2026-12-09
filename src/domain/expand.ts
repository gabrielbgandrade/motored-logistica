// Regras críticas 1, 2 e 3: expansão de kits, agregação e snapshot da composição.
import type { ProductInfo, SaleLine } from "./types";

export interface Origin {
  sale_item_id: string | null;
  /** SKUs dos kits/combos pelo caminho (vazio = vendido avulso). */
  via: string[];
  qty: number;
}

export interface PickLineDraft {
  productId: string;
  sku: string;
  ean: string | null;
  name: string;
  measure: string | null;
  brand: string | null;
  qtyRequired: number;
  origins: Origin[];
}

/** Composição de cada kit no momento da importação (regra 3). */
export interface KitSnapshot {
  sale_item_id: string | null;
  kit_id: string;
  kit_sku: string;
  kit_name: string;
  product_type: string;
  qty: number;
  via: string[];
  components: { product_id: string; sku: string; name: string; qty_per_kit: number; qty_total: number }[];
}

export interface ExpandResult {
  lines: PickLineDraft[];
  kits: KitSnapshot[];
  /** Linhas ignoradas por não serem físicas (frete, serviços). */
  skipped: { name: string; reason: string }[];
  /** Qualquer problema aqui impede a separação: a venda vai para com_problema. */
  problems: string[];
}

export interface ExpandOptions {
  /** Também expandir produtos do tipo `kit` do La Pyme. */
  expandKits: boolean;
}

export type ProductLookup = (ref: { productId: string | null; sku: string | null }) => ProductInfo | undefined;

const MAX_DEPTH = 4;
const SHIPPING_NAME = /^\s*(env[ií]o|envio|flete|shipping)\b/i;

export function isNonPhysicalLine(line: SaleLine): string | null {
  if (line.productType === "service") return "servicio";
  if (!line.productId && !line.sku && SHIPPING_NAME.test(line.name)) return "envío";
  return null;
}

export function expandSale(lines: SaleLine[], lookup: ProductLookup, opts: ExpandOptions): ExpandResult {
  const byProduct = new Map<string, PickLineDraft>();
  const order: string[] = [];
  const kits: KitSnapshot[] = [];
  const skipped: ExpandResult["skipped"] = [];
  const problems: string[] = [];

  const addPhysical = (p: ProductInfo, qty: number, origin: Origin) => {
    let line = byProduct.get(p.id);
    if (!line) {
      line = {
        productId: p.id,
        sku: p.sku,
        ean: p.ean,
        name: p.name,
        measure: p.measure,
        brand: p.brand,
        qtyRequired: 0,
        origins: [],
      };
      byProduct.set(p.id, line);
      order.push(p.id);
    }
    line.qtyRequired += qty;
    const same = line.origins.find(
      (o) => o.sale_item_id === origin.sale_item_id && o.via.join(">") === origin.via.join(">"),
    );
    if (same) same.qty += qty;
    else line.origins.push({ ...origin, via: [...origin.via] });
  };

  const isBundle = (p: ProductInfo) => p.productType === "combo" || (opts.expandKits && p.productType === "kit");

  const visit = (p: ProductInfo, qty: number, saleItemId: string | null, via: string[], depth: number) => {
    if (depth > MAX_DEPTH || via.includes(p.sku)) {
      problems.push(`Composición circular o demasiado profunda en ${[...via, p.sku].join(" > ")}`);
      return;
    }
    if (p.productType === "service") {
      skipped.push({ name: p.name, reason: "servicio" });
      return;
    }
    if (!isBundle(p)) {
      addPhysical(p, qty, { sale_item_id: saleItemId, via, qty });
      return;
    }
    if (p.components.length === 0) {
      problems.push(`El ${p.productType} ${p.sku} (${p.name}) no tiene componentes`);
      return;
    }
    const snap: KitSnapshot = {
      sale_item_id: saleItemId,
      kit_id: p.id,
      kit_sku: p.sku,
      kit_name: p.name,
      product_type: p.productType,
      qty,
      via: [...via],
      components: [],
    };
    kits.push(snap);
    for (const c of p.components) {
      if (!Number.isInteger(c.qty) || c.qty <= 0) {
        problems.push(`Cantidad inválida (${c.qty}) del componente ${c.sku} en ${p.sku}`);
        continue;
      }
      const child = lookup({ productId: c.product_id, sku: c.sku });
      if (!child) {
        problems.push(`Componente ${c.sku} del ${p.productType} ${p.sku} no encontrado en el catálogo`);
        continue;
      }
      const total = qty * c.qty;
      snap.components.push({
        product_id: child.id,
        sku: child.sku,
        name: child.name,
        qty_per_kit: c.qty,
        qty_total: total,
      });
      visit(child, total, saleItemId, [...via, p.sku], depth + 1);
    }
  };

  for (const line of lines) {
    const nonPhysical = isNonPhysicalLine(line);
    if (nonPhysical) {
      skipped.push({ name: line.name, reason: nonPhysical });
      continue;
    }
    if (!Number.isInteger(line.qty) || line.qty <= 0) {
      problems.push(`Cantidad inválida (${line.qty}) en "${line.name}"`);
      continue;
    }
    const p = lookup({ productId: line.productId, sku: line.sku });
    if (!p) {
      problems.push(`Producto "${line.name}" (${line.sku ?? line.productId ?? "sin SKU"}) no encontrado en el catálogo`);
      continue;
    }
    visit(p, line.qty, line.saleItemId, [], 0);
  }

  return { lines: order.map((id) => byProduct.get(id)!), kits, skipped, problems };
}
