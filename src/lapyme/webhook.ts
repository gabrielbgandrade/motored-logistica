// Verificação da assinatura dos webhooks do La Pyme.
// Ref.: https://docs.lapyme.com.ar/api-reference/webhooks
// Header `La-Pyme-Signature: t=<unix>,v1=<hex>`; v1 = HMAC-SHA256(secret, `${t}.${rawBody}`).
import { createHmac, timingSafeEqual } from "node:crypto";

/** Tolerância de relógio (anti-replay). A doc não exige; é uma proteção extra. */
export const SIGNATURE_TOLERANCE_SECONDS = 300;

export function parseSignatureHeader(header: string | null | undefined): { t: string; v1: string[] } | null {
  if (!header) return null;
  let t = "";
  const v1: string[] = [];
  for (const part of header.split(",")) {
    const i = part.indexOf("=");
    if (i < 0) continue;
    const k = part.slice(0, i).trim();
    const v = part.slice(i + 1).trim();
    if (k === "t") t = v;
    else if (k === "v1") v1.push(v);
  }
  return t && v1.length ? { t, v1 } : null;
}

export function signPayload(secret: string, timestamp: string | number, rawBody: string): string {
  return createHmac("sha256", secret).update(`${timestamp}.${rawBody}`).digest("hex");
}

export function verifySignature(input: {
  rawBody: string;
  header: string | null | undefined;
  secret: string;
  nowSeconds?: number;
}): { ok: true } | { ok: false; reason: string } {
  if (!input.secret) return { ok: false, reason: "secret no configurado" };
  const parsed = parseSignatureHeader(input.header);
  if (!parsed) return { ok: false, reason: "header de firma ausente o inválido" };
  const ts = Number(parsed.t);
  const now = input.nowSeconds ?? Math.floor(Date.now() / 1000);
  if (!Number.isFinite(ts) || Math.abs(now - ts) > SIGNATURE_TOLERANCE_SECONDS)
    return { ok: false, reason: "timestamp fuera de tolerancia" };
  const expected = Buffer.from(signPayload(input.secret, parsed.t, input.rawBody), "hex");
  for (const sig of parsed.v1) {
    if (!/^[0-9a-f]+$/i.test(sig)) continue;
    const got = Buffer.from(sig, "hex");
    if (got.length === expected.length && timingSafeEqual(got, expected)) return { ok: true };
  }
  return { ok: false, reason: "firma no coincide" };
}

export interface WebhookEnvelope {
  id: string;
  type: string;
  api_version?: string;
  created?: string;
  organization_id?: string;
  test?: boolean;
  data?: { object?: Record<string, any>; changed_fields?: string[] };
}
