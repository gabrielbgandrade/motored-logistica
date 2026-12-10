// Contrato de módulo (monólito modular).
//
// Cada funcionalidade vive em src/modules/<id>/ e se registra com um ModuleDef.
// Regras:
//  - O módulo NÃO desenha tela: devolve especificações de vista (src/core/ui/spec.ts)
//    e o núcleo (AppShell) renderiza. Sem HTML/CSS próprio no módulo.
//  - Um módulo usa outro só pelo service.ts público dele (nunca pelas rotas ou views).
//  - O núcleo (src/core) não conhece nenhum módulo; só a lista em src/modules/index.ts.
import type { Hono } from "hono";
import type { Ctx } from "./context";
import type { Env } from "./session";
import type { Role } from "./users";

export interface MenuItem {
  label: string;
  href: string;
  /** Prefixo de URL que deixa o item marcado (padrão: href). */
  match?: string;
  roles?: Role[];
}

export interface ModuleDef {
  id: string;
  name: string;
  /** Caminho SVG (traço 24×24) do ícone no lançador e na barra. */
  icon: string;
  /** Uma linha para o lançador. */
  summary: string;
  order: number;
  /** Prefixo de URL do módulo, ex.: "/pedidos". */
  base: string;
  /** Quem vê o módulo. Sem valor: todos os usuários logados. */
  roles?: Role[];
  menu: MenuItem[];
  /** Rotas autenticadas, montadas em `base`. */
  routes?(ctx: Ctx): Hono<Env>;
  /** Rotas públicas (ex.: webhook), montadas na raiz sem login. */
  publicRoutes?(app: Hono<Env>, ctx: Ctx): void;
  /** Rotas da versão celular, montadas em /m (autenticadas). */
  mobile?(ctx: Ctx): Hono<Env>;
  /** Número de pendências mostrado no lançador. */
  badge?(ctx: Ctx): number;
  /** Tarefas de fundo. Devolve função para parar. */
  start?(ctx: Ctx): () => void;
}

export function visibleModules(mods: ModuleDef[], role: Role): ModuleDef[] {
  return mods.filter((m) => !m.roles || m.roles.includes(role)).sort((a, b) => a.order - b.order);
}
