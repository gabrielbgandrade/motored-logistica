// Regras 1 (expansão), 2 (agregação) e 3 (snapshot da composição).
import { describe, expect, test } from "bun:test";
import { expandSale, type ProductLookup } from "../src/domain/expand";
import type { ProductInfo, SaleLine } from "../src/domain/types";

const p = (id: string, sku: string, name: string, extra: Partial<ProductInfo> = {}): ProductInfo => ({
  id,
  sku,
  ean: null,
  name,
  measure: null,
  brand: "PIRELLI",
  productType: "product",
  components: [],
  isActive: true,
  ...extra,
});

const front = p("p-110", "3978400", "110/70R17 54H TL PIRELLI DIABLO ROSSO 4");
const rear = p("p-140", "3978900", "140/70R17 66H TL PIRELLI DIABLO ROSSO 4");
const kit = p("p-kit", "2001020082", "KIT 140/70-17 + 110/70-17 PIRELLI DIABLO ROSSO 4", {
  productType: "combo",
  components: [
    { product_id: "p-110", sku: "3978400", qty: 1 },
    { product_id: "p-140", sku: "3978900", qty: 1 },
  ],
});

function catalog(...items: ProductInfo[]): ProductLookup {
  return ({ productId, sku }) =>
    items.find((x) => (productId && x.id === productId) || (!productId && sku && x.sku === sku));
}

const line = (productId: string | null, qty: number, extra: Partial<SaleLine> = {}): SaleLine => ({
  saleItemId: `item-${productId}`,
  productId,
  sku: null,
  name: "x",
  qty,
  productType: null,
  ...extra,
});

const opts = { expandKits: true };

describe("regra 1: expansão de kits", () => {
  test("1 kit vira 1 de cada componente; o kit não é linha física", () => {
    const r = expandSale([line("p-kit", 1)], catalog(front, rear, kit), opts);
    expect(r.problems).toEqual([]);
    expect(r.lines.map((l) => [l.sku, l.qtyRequired])).toEqual([
      ["3978400", 1],
      ["3978900", 1],
    ]);
    expect(r.lines.find((l) => l.sku === "2001020082")).toBeUndefined();
  });

  test("2 kits = 2 de cada componente", () => {
    const r = expandSale([line("p-kit", 2)], catalog(front, rear, kit), opts);
    expect(r.lines.map((l) => l.qtyRequired)).toEqual([2, 2]);
  });

  test("componente com quantidade > 1 é multiplicado pela quantidade do kit", () => {
    const par = p("p-par", "PAR", "PAR 140", {
      productType: "combo",
      components: [{ product_id: "p-140", sku: "3978900", qty: 2 }],
    });
    const r = expandSale([line("p-par", 3)], catalog(rear, par), opts);
    expect(r.lines).toHaveLength(1);
    expect(r.lines[0]!.qtyRequired).toBe(6);
  });

  test("kit aninhado (combo que contém kit) expande até os produtos físicos", () => {
    const inner = p("p-inner", "KIT-IN", "kit interno", {
      productType: "kit",
      components: [
        { product_id: "p-110", sku: "3978400", qty: 1 },
        { product_id: "p-140", sku: "3978900", qty: 1 },
      ],
    });
    const outer = p("p-outer", "COMBO-OUT", "combo externo", {
      productType: "combo",
      components: [
        { product_id: "p-inner", sku: "KIT-IN", qty: 2 },
        { product_id: "p-140", sku: "3978900", qty: 1 },
      ],
    });
    const r = expandSale([line("p-outer", 1)], catalog(front, rear, inner, outer), opts);
    expect(r.problems).toEqual([]);
    const bySku = Object.fromEntries(r.lines.map((l) => [l.sku, l.qtyRequired]));
    expect(bySku).toEqual({ "3978400": 2, "3978900": 3 });
    expect(r.lines[1]!.origins).toEqual([
      { sale_item_id: "item-p-outer", via: ["COMBO-OUT", "KIT-IN"], qty: 2 },
      { sale_item_id: "item-p-outer", via: ["COMBO-OUT"], qty: 1 },
    ]);
  });

  test("tipo `kit` do La Pyme só é expandido se expandKits=true", () => {
    const k = p("p-k", "K1", "kit", { productType: "kit", components: [{ product_id: "p-110", sku: "3978400", qty: 1 }] });
    expect(expandSale([line("p-k", 1)], catalog(front, k), { expandKits: true }).lines[0]!.sku).toBe("3978400");
    expect(expandSale([line("p-k", 1)], catalog(front, k), { expandKits: false }).lines[0]!.sku).toBe("K1");
  });

  test("combo sem componentes é problema (não some silenciosamente)", () => {
    const empty = p("p-e", "E", "combo vazio", { productType: "combo" });
    const r = expandSale([line("p-e", 1)], catalog(empty), opts);
    expect(r.lines).toEqual([]);
    expect(r.problems.length).toBe(1);
  });

  test("componente fora do catálogo é problema", () => {
    const r = expandSale([line("p-kit", 1)], catalog(front, kit), opts);
    expect(r.problems.some((m) => m.includes("3978900"))).toBe(true);
  });

  test("produto da venda fora do catálogo é problema", () => {
    const r = expandSale([line("nao-existe", 1, { name: "Pneu X" })], catalog(front), opts);
    expect(r.problems).toHaveLength(1);
    expect(r.lines).toEqual([]);
  });

  test("composição circular não trava e vira problema", () => {
    const a = p("a", "A", "a", { productType: "combo", components: [{ product_id: "b", sku: "B", qty: 1 }] });
    const b = p("b", "B", "b", { productType: "combo", components: [{ product_id: "a", sku: "A", qty: 1 }] });
    const r = expandSale([line("a", 1)], catalog(a, b), opts);
    expect(r.problems.length).toBeGreaterThan(0);
  });

  test("quantidade não inteira ou zero é problema", () => {
    expect(expandSale([line("p-110", 1.5)], catalog(front), opts).problems).toHaveLength(1);
    expect(expandSale([line("p-110", 0)], catalog(front), opts).problems).toHaveLength(1);
  });

  test("frete e serviços não entram na separação", () => {
    const r = expandSale(
      [
        line(null, 1, { name: "ENVIO", productType: null }),
        line("svc", 1, { productType: "service", name: "Montaje" }),
        line("p-110", 1),
      ],
      catalog(front),
      opts,
    );
    expect(r.problems).toEqual([]);
    expect(r.lines.map((l) => l.sku)).toEqual(["3978400"]);
    expect(r.skipped.map((s) => s.reason)).toEqual(["envío", "servicio"]);
  });

  test("busca por SKU quando a linha não tem product_id", () => {
    const r = expandSale([line(null, 1, { sku: "2001020082" })], catalog(front, rear, kit), opts);
    expect(r.lines.map((l) => l.sku)).toEqual(["3978400", "3978900"]);
  });
});

describe("regra 2: agregação", () => {
  test("mesmo produto de kit e avulso vira uma linha só, com a soma e as duas origens", () => {
    const r = expandSale([line("p-kit", 1), line("p-140", 2)], catalog(front, rear, kit), opts);
    expect(r.lines).toHaveLength(2);
    const l140 = r.lines.find((l) => l.sku === "3978900")!;
    expect(l140.qtyRequired).toBe(3);
    expect(l140.origins).toEqual([
      { sale_item_id: "item-p-kit", via: ["2001020082"], qty: 1 },
      { sale_item_id: "item-p-140", via: [], qty: 2 },
    ]);
  });

  test("o mesmo produto em duas linhas avulsas soma", () => {
    const r = expandSale(
      [line("p-110", 1, { saleItemId: "a" }), line("p-110", 1, { saleItemId: "b" })],
      catalog(front),
      opts,
    );
    expect(r.lines).toHaveLength(1);
    expect(r.lines[0]!.qtyRequired).toBe(2);
    expect(r.lines[0]!.origins).toHaveLength(2);
  });

  test("dois kits diferentes que compartilham um componente somam nele", () => {
    const kit2 = p("p-kit2", "KIT2", "kit 2", {
      productType: "combo",
      components: [{ product_id: "p-140", sku: "3978900", qty: 1 }],
    });
    const r = expandSale([line("p-kit", 1), line("p-kit2", 1)], catalog(front, rear, kit, kit2), opts);
    expect(r.lines.find((l) => l.sku === "3978900")!.qtyRequired).toBe(2);
  });
});

describe("regra 3: snapshot da composição", () => {
  test("o snapshot registra a composição usada e não muda se o kit mudar depois", () => {
    const mutableKit = structuredClone(kit);
    const r = expandSale([line("p-kit", 2)], catalog(front, rear, mutableKit), opts);
    const frozen = JSON.parse(JSON.stringify({ lines: r.lines, kits: r.kits }));

    // Kit alterado no La Pyme depois da importação
    mutableKit.components = [{ product_id: "p-110", sku: "3978400", qty: 2 }];

    expect(JSON.parse(JSON.stringify({ lines: r.lines, kits: r.kits }))).toEqual(frozen);
    expect(r.kits).toEqual([
      {
        sale_item_id: "item-p-kit",
        kit_id: "p-kit",
        kit_sku: "2001020082",
        kit_name: kit.name,
        product_type: "combo",
        qty: 2,
        via: [],
        components: [
          { product_id: "p-110", sku: "3978400", name: front.name, qty_per_kit: 1, qty_total: 2 },
          { product_id: "p-140", sku: "3978900", name: rear.name, qty_per_kit: 1, qty_total: 2 },
        ],
      },
    ]);
  });
});
