// Sonda SOMENTE LEITURA da API do La Pyme (Fase 0).
// Uso: LAPYME_API_KEY=... bun scripts/probe-lapyme.ts [--raw]
// Só faz GET. Por padrão mascara textos (nomes, e-mails, documentos) para poder colar a saída no chat.

export {};

const BASE = "https://api.lapyme.com.ar";
const KEY = process.env.LAPYME_API_KEY;
const RAW = process.argv.includes("--raw");
const KIT_SKU = "2001020082";

if (!KEY) {
  console.error("Defina LAPYME_API_KEY");
  process.exit(1);
}

async function get(path: string): Promise<any> {
  for (let attempt = 0; attempt < 4; attempt++) {
    const res = await fetch(BASE + path, {
      method: "GET",
      headers: { Authorization: `Bearer ${KEY}`, Accept: "application/json" },
    });
    if (res.status === 429 || res.status === 503) {
      const wait = Number(res.headers.get("Retry-After") ?? "2");
      await Bun.sleep(Math.min(wait, 30) * 1000);
      continue;
    }
    const body = await res.json().catch(() => null);
    if (!res.ok) return { __error: res.status, body };
    return body;
  }
  return { __error: "retries exhausted" };
}

// Mantém estrutura, ids, números, enums curtos e SKUs; mascara textos livres.
const KEEP_TEXT = /^(id|.*_id|object|sku|barcode|product_type|semantic_category|source|logistic_type|type|status|state|currency|code|key|field_type|scope|slug|color|.*_at|.*date|created|number|voucher_type)$/;
function mask(v: unknown, key = ""): unknown {
  if (RAW) return v;
  if (Array.isArray(v)) return v.slice(0, 5).map((x) => mask(x, key));
  if (v && typeof v === "object")
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, mask(x, k)]));
  if (typeof v === "string" && !KEEP_TEXT.test(key) && v.length > 2)
    return `${v.slice(0, 2)}…(${v.length})`;
  return v;
}

function show(title: string, data: unknown) {
  console.log(`\n===== ${title} =====`);
  console.log(JSON.stringify(mask(data), null, 2));
}

const fmt = (d: Date) => d.toISOString().slice(0, 10);
const today = new Date();
const from = new Date(today.getTime() - 14 * 86400_000);

// 1. Pontos de venda (nomes não mascarados: precisamos identificar Local / ML / Tiendanube)
const pos = await get("/api/v1/points-of-sale?include_inactive=true&limit=50");
console.log("\n===== PONTOS DE VENDA =====");
console.log(JSON.stringify(pos?.data ?? pos, null, 2));

// 2. Vendas recentes, com todos os campos que interessam
const fields = "id,document,customer,amounts,items,integration,reversesVoucher,audit,tags,metafields";
const sales = await get(
  `/api/v1/sales?date_from=${fmt(from)}&date_to=${fmt(today)}&limit=50&fields=${fields}`,
);
const list: any[] = sales?.data ?? [];
console.log(`\n${list.length} vendas nos últimos 14 dias (has_more=${sales?.has_more})`);

// Uma de cada tipo: por integration.source e por semantic_category
const seen = new Set<string>();
for (const s of list) {
  const k = `${s?.integration?.source ?? "sem-integracao"} / ${s?.document?.semantic_category}`;
  if (seen.has(k)) continue;
  seen.add(k);
  show(`VENDA (lista) — ${k}`, s);
  const detail = await get(`/api/v1/sales/${s.id}`);
  show(`VENDA (detalhe) — ${k}`, detail?.data ?? detail);
}

// Resumo de chaves de items/customer/document/integration em todas as vendas
const keys = (sel: (s: any) => any) =>
  [...new Set(list.flatMap((s) => [sel(s)].flat().filter(Boolean).flatMap((o: any) => Object.keys(o))))].sort();
show("CHAVES items[]", keys((s) => s.items));
show("CHAVES customer", keys((s) => s.customer));
show("CHAVES document", keys((s) => s.document));
show("CHAVES integration", keys((s) => s.integration));
show("CHAVES reverses_voucher", keys((s) => s.reverses_voucher));
show("CHAVES audit", keys((s) => s.audit));
console.log("\nintegration.source:", [...new Set(list.map((s) => s?.integration?.source ?? null))]);

// 3. Produto combo/kit
const kit = await get(`/api/v1/products?skus[]=${KIT_SKU}`);
show(`PRODUTO SKU ${KIT_SKU} (lista)`, kit);
const kitId = kit?.data?.[0]?.id;
if (kitId) show(`PRODUTO SKU ${KIT_SKU} (detalhe)`, (await get(`/api/v1/products/${kitId}`))?.data);
const combos = await get("/api/v1/products?product_type=combo&limit=3");
show("COMBOS (amostra)", combos?.data);
const kits = await get("/api/v1/products?product_type=kit&limit=3");
show("KITS (amostra)", kits?.data);

// 4. Webhooks: tipos de evento e endpoints já configurados (precisa de webhooks:read; ok falhar)
show("WEBHOOK EVENT TYPES", await get("/api/v1/webhook-event-types"));
show("WEBHOOK ENDPOINTS", await get("/api/v1/webhook-endpoints"));
