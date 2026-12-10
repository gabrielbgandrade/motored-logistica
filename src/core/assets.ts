// Versão dos arquivos estáticos: hash do conteúdo no link (?v=...).
// Cada deploy com CSS/JS novo gera URL nova, e o navegador não usa cópia velha do cache.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

export const PUBLIC_DIR = join(import.meta.dir, "../../public");
const NM = join(import.meta.dir, "../../node_modules");
export const STATIC_FILES: Record<string, string> = {
  "htmx.min.js": join(NM, "htmx.org/dist/htmx.min.js"),
  // Leitura pela câmera quando o navegador não tem BarcodeDetector (iPhone, Firefox).
  "zxing.min.js": join(NM, "@zxing/library/umd/index.min.js"),
};

const versions = new Map<string, string>();

export function asset(name: string): string {
  let v = versions.get(name);
  if (!v) {
    try {
      const buf = readFileSync(STATIC_FILES[name] ?? join(PUBLIC_DIR, name));
      v = createHash("sha256").update(buf).digest("hex").slice(0, 10);
    } catch {
      v = String(Date.now());
    }
    versions.set(name, v);
  }
  return `/static/${name}?v=${v}`;
}
