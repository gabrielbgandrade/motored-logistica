// Cliente SOMENTE LEITURA da API pública do La Pyme.
// Ref.: https://docs.lapyme.com.ar/api-reference (rotas em /api/v1, paginação por cursor, valores em centavos).
// Este app nunca escreve no La Pyme: não existe método de escrita aqui de propósito.

export type RawSale = Record<string, any>;
export type RawProduct = Record<string, any>;
export type RawPointOfSale = {
  id: string;
  number: number;
  name: string | null;
  is_active: boolean;
  warehouse_name?: string | null;
};

export interface Page<T> {
  data: T[];
  has_more: boolean;
  next_cursor: string | null;
}

export interface LapymeApi {
  readonly mode: "live" | "demo";
  listSales(q: { dateFrom: string; dateTo: string; cursor?: string | null }): Promise<Page<RawSale>>;
  getSale(id: string): Promise<RawSale | null>;
  listProducts(q: { cursor?: string | null; ids?: string[]; skus?: string[] }): Promise<Page<RawProduct>>;
  getProduct(id: string): Promise<RawProduct | null>;
  listPointsOfSale(): Promise<RawPointOfSale[]>;
}

export class LapymeError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
  ) {
    super(message);
  }
}

/** Campos pedidos na venda. `accounting` fica de fora (consulta extra, precisa de reports:read). */
export const SALE_FIELDS =
  "id,document,customer,amounts,items,integration,reversesVoucher,audit,tags,metafields";

export class LapymeHttpClient implements LapymeApi {
  readonly mode = "live" as const;
  private lastRequest = 0;
  /** ~100 req/min no máximo, abaixo do limite de 120/min por organização. */
  private readonly minIntervalMs = 600;

  constructor(
    private readonly apiKey: string,
    private readonly baseUrl = "https://api.lapyme.com.ar",
  ) {}

  private async get<T>(path: string, params?: URLSearchParams): Promise<T | null> {
    const url = this.baseUrl + path + (params && [...params].length ? `?${params}` : "");
    for (let attempt = 0; ; attempt++) {
      const wait = this.lastRequest + this.minIntervalMs - Date.now();
      if (wait > 0) await Bun.sleep(wait);
      this.lastRequest = Date.now();

      let res: Response;
      try {
        res = await fetch(url, {
          method: "GET",
          headers: { Authorization: `Bearer ${this.apiKey}`, Accept: "application/json" },
          signal: AbortSignal.timeout(20_000),
        });
      } catch (err) {
        if (attempt < 3) {
          await Bun.sleep(1000 * 2 ** attempt);
          continue;
        }
        throw new LapymeError(`Error de red con La Pyme: ${(err as Error).message}`, 0);
      }

      if (res.status === 404) return null;
      // 429 = cuota de la organización; 503 = verificación de credenciales ocupada. Ambos traen Retry-After.
      if ((res.status === 429 || res.status === 503 || res.status >= 500) && attempt < 3) {
        const retryAfter = Number(res.headers.get("Retry-After"));
        const base = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 1000 * 2 ** attempt;
        await Bun.sleep(Math.min(base + Math.random() * 1000, 60_000));
        continue;
      }
      const body: any = await res.json().catch(() => null);
      if (!res.ok) {
        // Nunca loguear headers: ahí está la API key.
        throw new LapymeError(
          `La Pyme ${res.status} ${body?.error?.code ?? ""} en GET ${path}: ${body?.error?.message ?? res.statusText}`,
          res.status,
          body?.error?.code,
        );
      }
      return body as T;
    }
  }

  async listSales(q: { dateFrom: string; dateTo: string; cursor?: string | null }) {
    const p = new URLSearchParams({
      date_from: q.dateFrom,
      date_to: q.dateTo,
      limit: "100",
      fields: SALE_FIELDS,
    });
    if (q.cursor) p.set("cursor", q.cursor);
    return (await this.get<Page<RawSale>>("/api/v1/sales", p)) ?? { data: [], has_more: false, next_cursor: null };
  }

  async getSale(id: string) {
    const r = await this.get<{ data: RawSale }>(`/api/v1/sales/${encodeURIComponent(id)}`);
    return r?.data ?? null;
  }

  async listProducts(q: { cursor?: string | null; ids?: string[]; skus?: string[] }) {
    const p = new URLSearchParams({ limit: "100" });
    for (const id of q.ids ?? []) p.append("ids[]", id);
    for (const sku of q.skus ?? []) p.append("skus[]", sku);
    if (q.cursor) p.set("cursor", q.cursor);
    return (await this.get<Page<RawProduct>>("/api/v1/products", p)) ?? { data: [], has_more: false, next_cursor: null };
  }

  async getProduct(id: string) {
    const r = await this.get<{ data: RawProduct }>(`/api/v1/products/${encodeURIComponent(id)}`);
    return r?.data ?? null;
  }

  async listPointsOfSale() {
    const out: RawPointOfSale[] = [];
    let cursor: string | null = null;
    do {
      const p = new URLSearchParams({ limit: "100", include_inactive: "true" });
      if (cursor) p.set("cursor", cursor);
      const page: Page<RawPointOfSale> | null = await this.get<Page<RawPointOfSale>>("/api/v1/points-of-sale", p);
      out.push(...(page?.data ?? []));
      cursor = page?.has_more ? page.next_cursor : null;
    } while (cursor);
    return out;
  }
}
