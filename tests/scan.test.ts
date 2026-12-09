// Regras 4 (resolução do código) e 5 (validação por unidade).
import { describe, expect, test } from "bun:test";
import { applyScan, isFullyPicked, normalizeCode, resolveCode, type LineState, type Resolvable } from "../src/domain/scan";

const products: Resolvable[] = [
  { id: "p-110", sku: "3978400", ean: null },
  { id: "p-140", sku: "3978900", ean: "8019227397895" },
  // SKU de um produto igual ao EAN de outro: EAN tem prioridade
  { id: "p-weird", sku: "8019227397895", ean: null },
  { id: "p-dup1", sku: "X1", ean: "7790000000001" },
  { id: "p-dup2", sku: "X2", ean: "7790000000001" },
  { id: "p-alpha", sku: "ab-12", ean: null },
];

const finder = {
  byEan: (c: string) => products.filter((p) => p.ean === c),
  bySku: (c: string) => products.filter((p) => p.sku.toUpperCase() === c.toUpperCase()),
};

describe("regra 4: resolução do código lido", () => {
  test("encontra por EAN", () => {
    const r = resolveCode("8019227397895", finder);
    expect(r).toMatchObject({ kind: "ok", matchedBy: "ean", product: { id: "p-140" } });
  });

  test("EAN tem prioridade sobre SKU igual", () => {
    const r = resolveCode("8019227397895", finder);
    expect(r.kind === "ok" && r.product.id).toBe("p-140");
  });

  test("sem EAN, encontra pelo SKU (Code128)", () => {
    expect(resolveCode("3978400", finder)).toMatchObject({ kind: "ok", matchedBy: "sku", product: { id: "p-110" } });
  });

  test("SKU sem diferenciar maiúsculas", () => {
    expect(resolveCode("AB-12", finder)).toMatchObject({ kind: "ok", product: { id: "p-alpha" } });
  });

  test("limpa Enter, espaços e caracteres de controle do leitor", () => {
    expect(normalizeCode("  3978400\r\n")).toBe("3978400");
    expect(resolveCode("\u00023978400\u0003\n", finder)).toMatchObject({ kind: "ok", product: { id: "p-110" } });
  });

  test("código desconhecido = erro", () => {
    expect(resolveCode("999", finder).kind).toBe("unknown");
    expect(resolveCode("", finder).kind).toBe("unknown");
    expect(resolveCode("   ", finder).kind).toBe("unknown");
  });

  test("EAN duplicado em dois produtos = ambíguo (erro, nunca escolhe um)", () => {
    expect(resolveCode("7790000000001", finder).kind).toBe("ambiguous");
  });

  test("ignora candidatos que o finder devolve mas não batem exatamente", () => {
    const sloppy = { byEan: () => products, bySku: () => products };
    expect(resolveCode("3978400", sloppy)).toMatchObject({ kind: "ok", product: { id: "p-110" } });
    expect(resolveCode("39784", sloppy).kind).toBe("unknown");
  });
});

describe("regra 5: validação por unidade", () => {
  const lines = (): LineState[] => [
    { id: 1, productId: "p-110", qtyRequired: 1, qtyScanned: 0 },
    { id: 2, productId: "p-140", qtyRequired: 2, qtyScanned: 0 },
  ];

  test("cada leitura soma exatamente 1", () => {
    const r = applyScan(lines(), "p-140");
    expect(r).toEqual({ kind: "ok", lineId: 2, qtyScanned: 1, lineComplete: false, allComplete: false });
  });

  test("produto que não pertence à venda = erro", () => {
    expect(applyScan(lines(), "p-outro")).toEqual({ kind: "not_in_order" });
  });

  test("leitura acima da quantidade exigida = erro", () => {
    const ls = lines();
    ls[0]!.qtyScanned = 1;
    expect(applyScan(ls, "p-110")).toEqual({ kind: "over_quantity", lineId: 1, qtyRequired: 1 });
  });

  test("allComplete só quando todas as linhas completam", () => {
    const ls = lines();
    ls[0]!.qtyScanned = 1;
    ls[1]!.qtyScanned = 1;
    expect(applyScan(ls, "p-140")).toMatchObject({ kind: "ok", lineComplete: true, allComplete: true });
  });

  test("sequência completa: a 4ª leitura do mesmo item é bloqueada", () => {
    const ls = lines();
    const seq = ["p-140", "p-110", "p-140", "p-140"].map((pid) => {
      const r = applyScan(ls, pid);
      if (r.kind === "ok") ls.find((l) => l.id === r.lineId)!.qtyScanned = r.qtyScanned;
      return r.kind;
    });
    expect(seq).toEqual(["ok", "ok", "ok", "over_quantity"]);
    expect(isFullyPicked(ls)).toBe(true);
  });

  test("isFullyPicked: venda sem linhas nunca está separada", () => {
    expect(isFullyPicked([])).toBe(false);
    expect(isFullyPicked([{ qtyRequired: 2, qtyScanned: 1 }])).toBe(false);
  });
});
