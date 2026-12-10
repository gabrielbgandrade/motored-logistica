// Especificações de vista: é o "contrato de API" entre módulos e AppShell.
// O módulo monta um destes objetos com dados; o núcleo decide como desenhar.
import type { Child } from "hono/jsx";

export type Tone = "neutral" | "info" | "success" | "warning" | "danger";

export interface Crumb {
  label: string;
  href?: string;
}

export interface Badge {
  label: string;
  tone?: Tone;
}

/** Botão ou link. `post` vira formulário POST com CSRF; `dialog` abre um diálogo da vista. */
export interface Action {
  label: string;
  kind?: "primary" | "secondary" | "danger";
  href?: string;
  post?: string;
  fields?: Record<string, string>;
  dialog?: string;
  disabled?: boolean;
  /** Abre em nova aba (só links). */
  newTab?: boolean;
}

export interface Notice {
  tone: Tone;
  text: Child;
  /** Some sozinho depois de alguns segundos (confirmações). */
  transient?: boolean;
}

// ---------- Formulários ----------

export interface FormField {
  name: string;
  label: string;
  type?: "text" | "password" | "pin" | "number" | "select" | "checkbox" | "hidden" | "search";
  value?: string | number | boolean | null;
  options?: { value: string; label: string }[];
  required?: boolean;
  placeholder?: string;
  minlength?: number;
  min?: number;
  max?: number;
  pattern?: string;
  autocomplete?: string;
  /** Envia o formulário ao mudar (select). */
  autosubmit?: boolean;
}

export interface FormSpec {
  action: string;
  method?: "get" | "post";
  fields: FormField[];
  submit?: string;
  submitKind?: "primary" | "secondary" | "danger";
  /** Campos lado a lado numa linha (filtros, edição em tabela). */
  inline?: boolean;
  /** Envio por htmx trocando um alvo. */
  hx?: { target: string; swap?: string };
  newTab?: boolean;
}

export interface DialogSpec {
  id: string;
  title: string;
  intro?: Child;
  form: FormSpec;
}

// ---------- Blocos de conteúdo ----------

export interface Column<R> {
  label: string;
  cell: (row: R) => Child;
  align?: "end";
  nowrap?: boolean;
  /** Coluna secundária: some em telas estreitas. */
  minor?: boolean;
}

export interface FieldItem {
  label: string;
  value: Child;
  /** Valor em destaque (conferência de etiqueta). */
  emphasis?: boolean;
}

export interface LogItem {
  at: string;
  who?: string | null;
  kind?: string;
  text: Child;
  detail?: Child;
  tone?: Tone;
}

export type Section =
  | { type: "fields"; title?: string; fields: FieldItem[]; columns?: 1 | 2 | 3 }
  | { type: "table"; title?: string; columns: Column<any>[]; rows: any[]; empty?: string; rowTone?: (r: any) => Tone | undefined }
  | { type: "form"; title?: string; form: FormSpec }
  | { type: "actions"; title?: string; actions: Action[] }
  | { type: "log"; title?: string; items: LogItem[]; empty?: string }
  | { type: "code"; title: string; text: string }
  | { type: "notice"; notice: Notice }
  | { type: "scanner"; scanner: ScannerSpec };

// ---------- Leitor (widget padrão do núcleo) ----------

export interface ScanLine {
  id: number;
  measure: string;
  name: string;
  sku: string;
  ean: string | null;
  origin: string;
  required: number;
  scanned: number;
}

export type ScanOutcome =
  | { kind: "ok"; lineId: number; measure: string; name: string; unit: number; of: number }
  | { kind: "error"; message: string; product?: string | null; code: string };

export interface ScannerSpec {
  scanUrl: string;
  releaseUrl: string;
  completeUrl: string;
  completeLabel: string;
  lines: ScanLine[];
  outcome?: ScanOutcome | null;
}

// ---------- Vistas ----------

export interface ListView<R = any> {
  type: "list";
  title: string;
  crumbs?: Crumb[];
  actions?: Action[];
  notices?: Notice[];
  search?: { action: string; value: string | null; placeholder: string; keep?: Record<string, string | null> };
  /** Filtros de estado (abas). */
  views?: { label: string; href: string; count?: number; active: boolean; tone?: Tone }[];
  /** Filtros rápidos (canal, etc.). */
  facets?: { label: string; href: string; active: boolean }[];
  columns: Column<R>[];
  rows: R[];
  rowHref?: (row: R) => string;
  rowTone?: (row: R) => Tone | undefined;
  empty: string;
  /** Atualiza a tabela sozinha (htmx). */
  live?: { url: string; trigger: string };
  /** Ação em lote: a tabela vira um formulário (ex.: quantidades para imprimir). */
  bulk?: { action: string; method?: "get" | "post"; newTab?: boolean; fields: FormField[]; submit: string };
}

export interface RecordView {
  type: "record";
  title: string;
  crumbs?: Crumb[];
  badges?: Badge[];
  actions?: Action[];
  /** Etapas do fluxo (barra de estado à direita). */
  steps?: { label: string; state: "done" | "current" | "todo" | "blocked" }[];
  notices?: Notice[];
  /** Região que recarrega sozinha (avisos em tempo real). */
  live?: { url: string; trigger: string };
  main: Section[];
  side?: Section[];
  dialogs?: DialogSpec[];
}

/** Página simples de configuração: blocos empilhados, sem barra de estado. */
export interface SettingsView {
  type: "settings";
  title: string;
  crumbs?: Crumb[];
  actions?: Action[];
  notices?: Notice[];
  sections: Section[];
  dialogs?: DialogSpec[];
}

export type DesktopView = ListView | RecordView | SettingsView;

// ---------- Celular: só separar ----------

export interface MobileList {
  type: "m-list";
  title: string;
  notices?: Notice[];
  items: { href: string; title: string; subtitle: string; meta: string; badge?: Badge; progress: [number, number] }[];
  empty: string;
  live?: { url: string; trigger: string };
}

export interface MobileScan {
  type: "m-scan";
  title: string;
  subtitle: string;
  back: string;
  notices?: Notice[];
  scanner: ScannerSpec;
  secondary: Action[];
  dialogs?: DialogSpec[];
  live?: { url: string; trigger: string };
}

export interface MobileMessage {
  type: "m-message";
  title: string;
  tone: Tone;
  text: Child;
  actions: Action[];
}

export type MobileView = MobileList | MobileScan | MobileMessage;

/** Documento de impressão (etiquetas). */
export interface PrintSheet {
  title: string;
  format: "rollo" | "a4";
  items: { heading: string; svg: string; caption: string }[];
}
