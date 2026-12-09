// Extrai a medida e a marca do nome do produto, para mostrar em fonte grande.
// Ex.: "140/70R17 66H TL PIRELLI DIABLO ROSSO 4" -> medida "140/70R17 66H", marca "PIRELLI".

const BRANDS = ["PIRELLI", "METZELER"];

// 140/70R17 66H · 110/70ZR17 54W · 90/90-18 51P · 80/100-18 47P · 3.00-18 · 140/70 R 17 · 4.10-18 59P
const MEASURE =
  /(\d{2,3}(?:[.,]\d{2})?(?:\/\d{2,3})?\s*(?:Z?R|-|B)\s*\d{2}(?:[.,]\d)?(?:\s*(?:M\/C\s*)?\(?\d{2,3}(?:\/\d{2,3})?[A-Z]{1,2}\)?(?=\s|$))?)/i;

export function extractMeasure(name: string): string | null {
  const m = name.match(MEASURE);
  return m ? m[1]!.replace(/\s+/g, " ").trim().toUpperCase() : null;
}

export function extractBrand(name: string): string | null {
  const upper = name.toUpperCase();
  return BRANDS.find((b) => upper.includes(b)) ?? null;
}
