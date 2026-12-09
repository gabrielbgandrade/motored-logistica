// Modo demonstração (LAPYME_DEMO=true): imita a API do La Pyme em memória, com o formato
// que esperamos da API real, para testar o app de ponta a ponta sem API key.
// As vendas simuladas passam pelo MESMO caminho de importação das vendas reais.
import type { LapymeApi, Page, RawPointOfSale, RawProduct, RawSale } from "./client";

const POS: RawPointOfSale[] = [
  { id: "00000000-0000-4000-8000-000000000001", number: 1, name: "Local", is_active: true },
  { id: "00000000-0000-4000-8000-000000000015", number: 15, name: "Mercadolibre", is_active: true },
  { id: "00000000-0000-4000-8000-000000000016", number: 16, name: "Tienda Nube", is_active: true },
];

let pid = 0;
const uuid = () => crypto.randomUUID();
const prodId = () => `10000000-0000-4000-8000-${String(++pid).padStart(12, "0")}`;

function tire(sku: string, name: string, barcode: string | null = null): RawProduct {
  return {
    object: "product",
    id: prodId(),
    sku,
    barcode,
    name,
    product_type: "product",
    is_active: true,
    components: [],
    updated_at: new Date().toISOString(),
  };
}

function combo(sku: string, name: string, parts: RawProduct[], type: "combo" | "kit" = "combo"): RawProduct {
  return {
    object: "product",
    id: prodId(),
    sku,
    barcode: null,
    name,
    product_type: type,
    is_active: true,
    components: parts.map((p) => ({ product_id: p.id, name: p.name, sku: p.sku, quantity: 1 })),
    updated_at: new Date().toISOString(),
  };
}

const dr110 = tire("3978400", "110/70R17 54H TL PIRELLI DIABLO ROSSO 4");
const dr140 = tire("3978900", "140/70R17 66H TL PIRELLI DIABLO ROSSO 4", "8019227397895");
const cd90 = tire("2155200", "90/90-18 51P TL PIRELLI CITY DRAGON");
const cd80 = tire("2155100", "80/100-18 47P TL PIRELLI CITY DRAGON");
const m9f = tire("3150400", "120/70ZR17 58W TL METZELER SPORTEC M9 RR", "8019227315042");
const m9r = tire("3150700", "180/55ZR17 73W TL METZELER SPORTEC M9 RR");
const tnf = tire("4024600", "110/80R19 59V TL METZELER TOURANCE NEXT 2");
const tnr = tire("4024900", "150/70R17 69V TL METZELER TOURANCE NEXT 2");
const mt60 = tire("2475800", "130/80-17 65H TL PIRELLI MT 60 RS");
const st = tire("1870200", "2.75-18 42P TT PIRELLI SUPER CITY");

const products: RawProduct[] = [
  dr110,
  dr140,
  cd90,
  cd80,
  m9f,
  m9r,
  tnf,
  tnr,
  mt60,
  st,
  combo("2001020082", "KIT 140/70-17 + 110/70-17 PIRELLI DIABLO ROSSO 4", [dr110, dr140]),
  combo("2001020150", "KIT 90/90-18 + 80/100-18 PIRELLI CITY DRAGON TL", [cd90, cd80]),
  combo("2001020200", "KIT 120/70-17 + 180/55-17 METZELER SPORTEC M9 RR", [m9f, m9r]),
  combo("2001020210", "KIT 110/80-19 + 150/70-17 METZELER TOURANCE NEXT 2", [tnf, tnr]),
  {
    object: "product",
    id: prodId(),
    sku: "MONTAJE",
    barcode: null,
    name: "MONTAJE Y BALANCEO",
    product_type: "service",
    is_active: true,
    components: [],
  },
];

const BUYERS = ["MELIAN HUGO", "GOMEZ LUCIA", "PEREYRA MARTIN", "SOSA CAROLINA", "FERNANDEZ DIEGO", "ROMERO PAULA"];
const pick = <T,>(a: T[]): T => a[Math.floor(Math.random() * a.length)]!;
const digits = (n: number) => Array.from({ length: n }, () => Math.floor(Math.random() * 10)).join("");

export type DemoChannel = "local" | "mercadolibre" | "tiendanube";

export class DemoLapyme implements LapymeApi {
  readonly mode = "demo" as const;
  private sales = new Map<string, RawSale>();
  private seq = 1200;

  async listSales(q: { dateFrom: string; dateTo: string; cursor?: string | null }): Promise<Page<RawSale>> {
    const data = [...this.sales.values()].filter((s) => {
      const d = String(s.document?.invoice_date ?? "");
      return d >= q.dateFrom && d <= q.dateTo;
    });
    return { data, has_more: false, next_cursor: null };
  }

  async getSale(id: string) {
    return this.sales.get(id) ?? null;
  }

  async listProducts(q: { cursor?: string | null; ids?: string[]; skus?: string[] }): Promise<Page<RawProduct>> {
    let data = products;
    if (q.ids?.length || q.skus?.length) {
      const skus = (q.skus ?? []).map((s) => s.toUpperCase());
      data = products.filter((p) => q.ids?.includes(p.id) || skus.includes(String(p.sku).toUpperCase()));
    }
    return { data, has_more: false, next_cursor: null };
  }

  async getProduct(id: string) {
    return products.find((p) => p.id === id) ?? null;
  }

  async listPointsOfSale() {
    return POS;
  }

  // ---------- Simulação ----------

  createSale(channel: DemoChannel): RawSale {
    const pos = POS[channel === "local" ? 0 : channel === "mercadolibre" ? 1 : 2]!;
    const sellable = products.filter((p) => p.product_type !== "service");
    const items: any[] = [];
    const n = 1 + Math.floor(Math.random() * 2);
    for (let i = 0; i < n; i++) {
      const p = pick(sellable);
      const existing = items.find((it) => it.product_id === p.id);
      if (existing) existing.quantity += 1;
      else
        items.push({
          id: uuid(),
          product_id: p.id,
          sku: p.sku,
          product_name: p.name,
          product_type: p.product_type,
          quantity: Math.random() < 0.15 ? 2 : 1,
        });
    }
    if (channel !== "local" && Math.random() < 0.5)
      items.push({ id: uuid(), product_id: null, sku: null, product_name: "ENVIO", product_type: null, quantity: 1 });

    const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/Argentina/Buenos_Aires" });
    const number = ++this.seq;
    const sale: RawSale = {
      object: "sale",
      id: uuid(),
      document: {
        semantic_category: "invoice",
        point_of_sale_id: pos.id,
        point_of_sale_number: pos.number,
        formatted_number: `Factura B ${String(pos.number).padStart(5, "0")}-${String(number).padStart(8, "0")}`,
        invoice_date: today,
        file: { status: "missing", url: null },
      },
      customer: { name: pick(BUYERS) },
      items,
      integration:
        channel === "local"
          ? { source: null, external_id: null, account: null, shipping: null }
          : {
              source: channel === "mercadolibre" ? "MERCADOLIBRE" : "TIENDANUBE",
              external_id: channel === "mercadolibre" ? `20000${digits(11)}` : digits(10),
              account: { name: "MOTORED" },
              shipping:
                channel === "mercadolibre"
                  ? { id: `4${digits(10)}`, method: "Mercado Envíos", logistic_type: "cross_docking" }
                  : { id: digits(9), method: "Correo Argentino", logistic_type: null },
            },
      reverses_voucher: null,
      audit: { created_at: new Date().toISOString() },
      tags: [],
      metafields: [],
    };
    this.sales.set(sale.id, sale);
    return sale;
  }

  /** Nota de crédito que reverte a venda (como o La Pyme faz num cancelamento). */
  createCreditNote(saleId: string): RawSale | null {
    const orig = this.sales.get(saleId);
    if (!orig) return null;
    const note: RawSale = {
      ...structuredClone(orig),
      id: uuid(),
      document: {
        ...orig.document,
        semantic_category: "credit_note",
        formatted_number: `Nota de Crédito B ${String(orig.document.point_of_sale_number).padStart(5, "0")}-${String(++this.seq).padStart(8, "0")}`,
      },
      reverses_voucher: { semantic_category: "invoice", id: orig.id },
    };
    this.sales.set(note.id, note);
    return note;
  }

  get knownSaleIds() {
    return [...this.sales.values()].filter((s) => s.document?.semantic_category === "invoice").map((s) => s.id);
  }
}
