// Configuração lida das variáveis de ambiente. Nada aqui vai para o navegador.

function bool(v: string | undefined, def: boolean): boolean {
  if (v === undefined || v === "") return def;
  return ["1", "true", "yes", "si", "sí"].includes(v.toLowerCase());
}

function int(v: string | undefined, def: number): number {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : def;
}

const env = process.env;

export const config = {
  port: int(env.PORT, 3000),
  dev: env.NODE_ENV === "development",
  dbPath: env.DB_PATH || "/data/app.db",
  tz: env.TZ || "America/Argentina/Buenos_Aires",

  sessionSecret: env.SESSION_SECRET || "",
  /** Cookies `Secure`. Desligue só para testar via http em rede local. */
  cookieSecure: bool(env.COOKIE_SECURE, env.NODE_ENV !== "development"),

  adminUser: env.ADMIN_USER || "",
  adminPassword: env.ADMIN_PASSWORD || "",

  lapyme: {
    apiKey: env.LAPYME_API_KEY || "",
    baseUrl: env.LAPYME_BASE_URL || "https://api.lapyme.com.ar",
    webhookSecret: env.LAPYME_WEBHOOK_SECRET || "",
    /** Modo demonstração: usa dados fictícios em vez da API real. */
    demo: bool(env.LAPYME_DEMO, false),
    /** Intervalo do sync de segurança de vendas. */
    syncIntervalMs: int(env.SYNC_INTERVAL_SECONDS, 120) * 1000,
    /** Janela do sync de segurança (dias para trás, contando hoje). */
    syncWindowDays: int(env.SYNC_WINDOW_DAYS, 2),
    /** Sync completo do catálogo de produtos. */
    productSyncIntervalMs: int(env.PRODUCT_SYNC_HOURS, 24) * 3600_000,
    /** Expandir também produtos do tipo `kit` do La Pyme (além de `combo`). */
    expandKits: bool(env.EXPAND_KITS, true),
  },

  /** Lock de separação: um usuário por venda. */
  lockTtlMs: int(env.PICK_LOCK_SECONDS, 120) * 1000,
};

export function validateConfig(): string[] {
  const problems: string[] = [];
  if (!config.sessionSecret || config.sessionSecret.length < 32)
    problems.push("SESSION_SECRET ausente o con menos de 32 caracteres");
  if (!config.lapyme.demo && !config.lapyme.apiKey)
    problems.push("LAPYME_API_KEY ausente (o activá LAPYME_DEMO=true)");
  if (!config.lapyme.demo && !config.lapyme.webhookSecret)
    problems.push("LAPYME_WEBHOOK_SECRET ausente: el webhook va a rechazar todo (el sync sigue funcionando)");
  return problems;
}
