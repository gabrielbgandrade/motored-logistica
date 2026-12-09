// Regras críticas 4 e 5: resolução do código lido e validação por unidade.

export interface Resolvable {
  id: string;
  sku: string;
  ean: string | null;
}

export type ResolveResult<P> =
  | { kind: "ok"; product: P; matchedBy: "ean" | "sku" }
  | { kind: "unknown" }
  | { kind: "ambiguous"; matchedBy: "ean" | "sku"; products: P[] };

/** Limpa o que o leitor-teclado pode mandar a mais (espaços, Enter, caracteres de controle). */
export function normalizeCode(raw: string): string {
  return raw.replace(/[\u0000-\u001f\u007f]/g, "").trim();
}

/**
 * Primeiro procura por EAN; só se nenhum produto tiver esse EAN, procura por SKU.
 * Código desconhecido ou ambíguo = erro.
 */
export function resolveCode<P extends Resolvable>(
  raw: string,
  find: { byEan(code: string): P[]; bySku(code: string): P[] },
): ResolveResult<P> {
  const code = normalizeCode(raw);
  if (!code) return { kind: "unknown" };

  const byEan = dedupe(find.byEan(code).filter((p) => p.ean !== null && p.ean === code));
  if (byEan.length === 1) return { kind: "ok", product: byEan[0]!, matchedBy: "ean" };
  if (byEan.length > 1) return { kind: "ambiguous", matchedBy: "ean", products: byEan };

  const upper = code.toUpperCase();
  const bySku = dedupe(find.bySku(code).filter((p) => p.sku.toUpperCase() === upper));
  if (bySku.length === 1) return { kind: "ok", product: bySku[0]!, matchedBy: "sku" };
  if (bySku.length > 1) return { kind: "ambiguous", matchedBy: "sku", products: bySku };

  return { kind: "unknown" };
}

function dedupe<P extends Resolvable>(list: P[]): P[] {
  const seen = new Set<string>();
  return list.filter((p) => (seen.has(p.id) ? false : (seen.add(p.id), true)));
}

export interface LineState {
  id: number;
  productId: string;
  qtyRequired: number;
  qtyScanned: number;
}

export type ScanResult =
  | { kind: "ok"; lineId: number; qtyScanned: number; lineComplete: boolean; allComplete: boolean }
  | { kind: "not_in_order" }
  | { kind: "over_quantity"; lineId: number; qtyRequired: number };

/** Cada leitura soma exatamente 1 unidade. Produto fora da venda ou acima do exigido = erro bloqueante. */
export function applyScan(lines: LineState[], productId: string): ScanResult {
  const line = lines.find((l) => l.productId === productId);
  if (!line) return { kind: "not_in_order" };
  if (line.qtyScanned >= line.qtyRequired)
    return { kind: "over_quantity", lineId: line.id, qtyRequired: line.qtyRequired };
  const qtyScanned = line.qtyScanned + 1;
  const allComplete = lines.every((l) => (l.id === line.id ? qtyScanned : l.qtyScanned) >= l.qtyRequired);
  return { kind: "ok", lineId: line.id, qtyScanned, lineComplete: qtyScanned >= line.qtyRequired, allComplete };
}

export function isFullyPicked(lines: Pick<LineState, "qtyRequired" | "qtyScanned">[]): boolean {
  return lines.length > 0 && lines.every((l) => l.qtyScanned === l.qtyRequired);
}
