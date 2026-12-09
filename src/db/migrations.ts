// Migrações versionadas. Nunca edite uma migração já publicada: adicione uma nova.

export const migrations: { version: number; name: string; sql: string }[] = [
  {
    version: 1,
    name: "init",
    sql: `
CREATE TABLE users (
  id            INTEGER PRIMARY KEY,
  name          TEXT NOT NULL,
  login         TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  pin_hash      TEXT,
  role          TEXT NOT NULL CHECK (role IN ('operador','supervisor','admin')),
  active        INTEGER NOT NULL DEFAULT 1,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE sessions (
  id          TEXT PRIMARY KEY,
  user_id     INTEGER NOT NULL REFERENCES users(id),
  csrf_token  TEXT NOT NULL,
  expires_at  INTEGER NOT NULL,
  created_at  INTEGER NOT NULL
);
CREATE INDEX sessions_user ON sessions(user_id);

CREATE TABLE products_cache (
  id              TEXT PRIMARY KEY,          -- id da variante no La Pyme
  sku             TEXT NOT NULL,
  ean             TEXT,
  name            TEXT NOT NULL,
  measure         TEXT,
  brand           TEXT,
  product_type    TEXT NOT NULL,             -- product | service | combo | kit
  is_combo        INTEGER NOT NULL DEFAULT 0,
  components      TEXT NOT NULL DEFAULT '[]',-- [{product_id, sku, qty}]
  is_active       INTEGER NOT NULL DEFAULT 1,
  lapyme_updated_at TEXT,
  updated_at      TEXT NOT NULL
);
CREATE INDEX products_sku ON products_cache(sku COLLATE NOCASE);
CREATE INDEX products_ean ON products_cache(ean);

CREATE TABLE orders (
  id              INTEGER PRIMARY KEY,
  sale_id         TEXT NOT NULL UNIQUE,      -- id da venda no La Pyme
  channel         TEXT NOT NULL CHECK (channel IN ('local','mercadolibre','tiendanube')),
  external_id     TEXT,
  shipping_id     TEXT,
  logistic_type   TEXT,
  buyer           TEXT,
  invoice_label   TEXT,
  sale_date       TEXT,
  status          TEXT NOT NULL,
  status_before_problem TEXT,
  problem_kind    TEXT,
  problem_detail  TEXT,
  items_fingerprint TEXT NOT NULL,
  snapshot        TEXT NOT NULL,             -- venda original (JSON), na importação
  latest          TEXT NOT NULL,             -- última versão recebida (JSON)
  expansion       TEXT NOT NULL,             -- composição dos kits no momento da importação
  locked_by       INTEGER REFERENCES users(id),
  locked_until    INTEGER,
  picked_by       INTEGER REFERENCES users(id),
  picked_at       TEXT,
  shipped_by      INTEGER REFERENCES users(id),
  shipped_at      TEXT,
  imported_at     TEXT NOT NULL,
  updated_at      TEXT NOT NULL
);
CREATE INDEX orders_status ON orders(status, channel);
CREATE INDEX orders_external ON orders(external_id);

CREATE TABLE pick_lines (
  id            INTEGER PRIMARY KEY,
  order_id      INTEGER NOT NULL REFERENCES orders(id),
  product_id    TEXT NOT NULL,
  sku           TEXT NOT NULL,
  ean           TEXT,
  name          TEXT NOT NULL,
  measure       TEXT,
  brand         TEXT,
  qty_required  INTEGER NOT NULL,
  qty_scanned   INTEGER NOT NULL DEFAULT 0,
  origins       TEXT NOT NULL,               -- [{sale_item_id, via_sku, via_name, qty}]
  position      INTEGER NOT NULL,
  UNIQUE (order_id, product_id)
);

CREATE TABLE scans (
  id            INTEGER PRIMARY KEY,
  order_id      INTEGER NOT NULL REFERENCES orders(id),
  code          TEXT NOT NULL,
  product_id    TEXT,
  pick_line_id  INTEGER REFERENCES pick_lines(id),
  result        TEXT NOT NULL,               -- ok | unknown_code | not_in_order | over_quantity | manual
  matched_by    TEXT,                        -- ean | sku | manual
  user_id       INTEGER NOT NULL REFERENCES users(id),
  created_at    TEXT NOT NULL
);
CREATE INDEX scans_order ON scans(order_id);

-- Auditoria: somente inserção.
CREATE TABLE events (
  id          INTEGER PRIMARY KEY,
  order_id    INTEGER REFERENCES orders(id),
  user_id     INTEGER REFERENCES users(id),
  action      TEXT NOT NULL,
  from_status TEXT,
  to_status   TEXT,
  reason      TEXT,
  data        TEXT,
  created_at  TEXT NOT NULL
);
CREATE INDEX events_order ON events(order_id);
CREATE TRIGGER events_no_update BEFORE UPDATE ON events
  BEGIN SELECT RAISE(ABORT, 'events es append-only'); END;
CREATE TRIGGER events_no_delete BEFORE DELETE ON events
  BEGIN SELECT RAISE(ABORT, 'events es append-only'); END;

CREATE TABLE webhook_inbox (
  event_id     TEXT PRIMARY KEY,
  type         TEXT NOT NULL,
  payload      TEXT NOT NULL,
  received_at  TEXT NOT NULL,
  processed_at TEXT,
  attempts     INTEGER NOT NULL DEFAULT 0,
  last_error   TEXT
);

-- Notas de crédito que ainda não casaram com nenhuma venda importada.
CREATE TABLE pending_reversals (
  sale_id       TEXT PRIMARY KEY,            -- id da nota de crédito
  reverses_id   TEXT,
  external_id   TEXT,
  payload       TEXT NOT NULL,
  received_at   TEXT NOT NULL
);

CREATE TABLE settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE integration_log (
  id         INTEGER PRIMARY KEY,
  level      TEXT NOT NULL,                  -- info | error
  source     TEXT NOT NULL,                  -- webhook | sync | products | api
  message    TEXT NOT NULL,
  created_at TEXT NOT NULL
);
`,
  },
];
