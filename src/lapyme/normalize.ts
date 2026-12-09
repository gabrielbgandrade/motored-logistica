// Tradução do formato do La Pyme para o modelo do app.
//
// ATENÇÃO: a documentação pública não tipa `items[]`, `customer` nem o ponto de venda dentro da venda
// (ver docs/lapyme-api.md). Por isso cada campo é lido de vários nomes candidatos. Quando tivermos
// a resposta real (scripts/probe-lapyme.ts), basta ajustar ESTE arquivo.
import { extractBrand, extractMeasure } from "../domain/product-text";
import type { Channel, ProductInfo, ProductType, SaleLine } from "../domain/types";
import type { RawProduct, RawSale } from "./client";

const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : typeof v === "number" ? String(v) : null);
const first = (...vals: unknown[]) => {
  for (const v of vals) {
    const s = str(v);
    if (s) return s;
  }
  return null;
};

// ---------- Produtos ----------

const PRODUCT_TYPES: ProductType[] = ["product", "service", "combo", "kit"];

export function normalizeProduct(raw: RawProduct): ProductInfo {
  const name = first(raw.name) ?? "(sin nombre)";
  const type = PRODUCT_TYPES.includes(raw.product_type) ? (raw.product_type as ProductType) : "product";
  const components = Array.isArray(raw.components)
    ? raw.components.map((c: any) => ({
        product_id: String(c.product_id ?? c.productId ?? ""),
        sku: String(c.sku ?? ""),
        qty: Number(c.quantity ?? c.qty ?? 0),
      }))
    : [];
  return {
    id: String(raw.id),
    sku: first(raw.sku) ?? "",
    ean: first(raw.barcode),
    name,
    measure: extractMeasure(name),
    brand: extractBrand(name),
    productType: type,
    components,
    isActive: raw.is_active !== false,
  };
}

// ---------- Ponto de venda / canal ----------

export interface PosRef {
  id: string | null;
  number: number | null;
}

export function salePos(raw: RawSale): PosRef {
  const d = raw.document ?? {};
  const id = first(
    raw.point_of_sale_id,
    raw.point_of_sale?.id,
    d.point_of_sale_id,
    d.point_of_sale?.id,
  );
  const num = Number(
    raw.point_of_sale_number ?? raw.point_of_sale?.number ?? d.point_of_sale_number ?? d.point_of_sale?.number,
  );
  return { id, number: Number.isFinite(num) && num > 0 ? num : null };
}

/** Canal pela integração (Mercado Libre / Tiendanube). `null` = sem integração reconhecida. */
export function channelFromSource(source: string | null): Channel | null {
  if (!source) return null;
  const s = source.toLowerCase().replace(/[\s_-]/g, "");
  if (s.includes("mercadolibre") || s.includes("meli") || s === "ml") return "mercadolibre";
  if (s.includes("tiendanube") || s.includes("nuvemshop") || s === "tn") return "tiendanube";
  return null;
}

/** Canal pelo nome do ponto de venda ("Local", "Mercadolibre", "Tienda Nube"). */
export function channelFromPosName(name: string | null | undefined): Channel | null {
  if (!name) return null;
  const s = name.toLowerCase().replace(/[\s_-]/g, "");
  if (s.includes("mercado") || s.includes("meli")) return "mercadolibre";
  if (s.includes("tienda") || s.includes("nube")) return "tiendanube";
  if (s.includes("local") || s.includes("mostrador") || s.includes("salon")) return "local";
  return null;
}

// ---------- Venda ----------

export type DocKind = "invoice" | "credit_note" | "debit_note";

export interface NormalizedSale {
  id: string;
  deleted: boolean;
  kind: DocKind;
  source: string | null;
  pos: PosRef;
  externalId: string | null;
  shippingId: string | null;
  logisticType: string | null;
  buyer: string | null;
  invoiceLabel: string | null;
  date: string | null;
  lines: SaleLine[];
  /** Para notas de crédito/débito: id da venda original, se a API informar. */
  reversesSaleId: string | null;
}

export function saleKind(raw: RawSale): DocKind {
  const k = first(raw.document?.semantic_category, raw.document_kind, raw.document?.kind);
  if (k === "credit_note" || k === "debit_note") return k;
  if (k && /cr[eé]dit/i.test(k)) return "credit_note";
  return "invoice";
}

function normalizeItem(it: any): SaleLine {
  const product = it.product ?? {};
  const qty = Number(it.quantity ?? it.qty ?? it.cantidad);
  return {
    saleItemId: first(it.id, it.sale_item_id, it.item_id),
    productId: first(it.product_id, it.productId, it.variant_id, product.id),
    sku: first(it.sku, it.product_sku, product.sku),
    name: first(it.product_name, it.name, it.description, product.name) ?? "(sin nombre)",
    qty: Number.isFinite(qty) ? qty : NaN,
    productType: first(it.product_type, product.product_type),
  };
}

export function normalizeSale(raw: RawSale): NormalizedSale {
  const c = raw.customer ?? {};
  const d = raw.document ?? {};
  const integ = raw.integration ?? {};
  const rv = raw.reverses_voucher ?? raw.reversesVoucher ?? null;
  return {
    id: String(raw.id),
    deleted: raw.deleted === true,
    kind: saleKind(raw),
    source: first(integ.source),
    pos: salePos(raw),
    externalId: first(integ.external_id),
    shippingId: first(integ.shipping?.id),
    logisticType: first(integ.shipping?.logistic_type),
    buyer: first(
      c.name,
      c.business_name,
      c.legal_name,
      c.display_name,
      c.full_name,
      [c.first_name, c.last_name].filter(Boolean).join(" "),
    ),
    invoiceLabel: first(
      d.formatted_number,
      d.formatted_invoice_number,
      raw.formatted_invoice_number,
      d.number,
    ),
    date: first(d.invoice_date, d.date, raw.invoice_date, raw.audit?.created_at, raw.created_at),
    lines: Array.isArray(raw.items) ? raw.items.map(normalizeItem) : [],
    reversesSaleId: rv ? first(rv.id, rv.sale_id, rv.voucher_id) : null,
  };
}

/** Impressão digital das linhas: detecta se a venda mudou depois da importação. */
export function itemsFingerprint(lines: SaleLine[]): string {
  const key = lines
    .map((l) => `${l.productId ?? ""}|${l.sku ?? ""}|${l.qty}`)
    .sort()
    .join(";");
  return new Bun.CryptoHasher("sha256").update(key).digest("hex").slice(0, 32);
}
