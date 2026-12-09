# La Pyme API — achados da Fase 0

> Investigação feita em 2026-12-09 a partir da **documentação oficial** (`docs.lapyme.com.ar`,
> incluindo o OpenAPI completo em `/api-reference/openapi.json`) e do **SDK `lapyme` 0.3.1** (npm).
> **Nenhuma chamada autenticada foi feita**: não havia `LAPYME_API_KEY` na sessão.
> Os itens marcados ⚠️ precisam ser confirmados com dados reais — veja
> [`scripts/probe-lapyme.ts`](../scripts/probe-lapyme.ts) e a seção "Pendências".

## Confirmado pelas capturas do painel (2026-12-09)

- Venda de ML mostra `Mercado Libre #2000016555608181` (link externo) → é o `integration.external_id`.
- A **linha da venda é o próprio kit** (`KIT 90/90-18 + 80/100-18 PIRELLI CITY DRAGON TL`, SKU `2001020150`, qtd 1),
  não os componentes → a expansão é feita pelo app, com a composição lida do produto.
- PDVs: `Local`, `Mercadolibre` (nº 00015), `Tienda Nube`. Canais no filtro do painel: Venta directa, Pedidos,
  Mercado Libre, Tiendanube, WooCommerce, Shopify, API.
- "Vendido a MELIAN HUGO" = cliente da venda (`customer`). Depósito: `Motored La Plata`.
- O app classifica o canal por `integration.source` e, se não houver, pelo PDV (mapeável em Admin).

## 0. Básico

| Item | Valor |
|---|---|
| Base URL | `https://api.lapyme.com.ar` — **todas as rotas começam com `/api/v1/`** (não `/v1/`) |
| Auth | `Authorization: Bearer <LAPYME_API_KEY>` |
| Paginação | cursor: resposta `{ data[], has_more, next_cursor, object: "list" }`; próxima página com `?cursor=` |
| Dinheiro | inteiros em **centavos** |
| Erros | envelope `{ request_id, error: { type, code, message, retryable, details[] } }` |
| Idempotência | header `Idempotency-Key` nas escritas (irrelevante para nós: app só-leitura) |
| Rate limit | **5000 req/hora** e **120 req/min por organização** (compartilhado entre todas as keys). `429` com `Retry-After`. `503` com `Retry-After: 1` quando a verificação de credencial está ocupada (máx. 3 retries com backoff ≤ 8 s). Webhooks não contam. |
| Permissões da key | por módulo: `Ninguno` / `Lectura` / `Escritura` (Configuración > Integraciones > API). **Para este app basta Lectura em Ventas e Productos** (+ Puntos de venta, se aparecer). |

## 1. Ponto de venda de uma venda

- `GET /api/v1/points-of-sale` → `{ id (uuid), number, name, warehouse_id, warehouse_name, is_afip_enabled, is_active }`.
- `GET /api/v1/sales` aceita filtro `point_of_sale_ids=<uuid>,<uuid>`.
- ⚠️ **O schema público da venda não documenta o campo do PDV** no objeto da venda
  (o `POST /sales` usa `point_of_sale_id`; na leitura provavelmente vem dentro de `document`,
  que aceita propriedades extras). Confirmar com o probe.
- **Alternativa robusta** para o canal: `integration.source` (ver §5). Uma venda de ML/Tiendanube
  traz `integration.source`/`external_id`; uma venda de balcão traz `null`. O PDV fica como
  segunda fonte (e como filtro no sync: `point_of_sale_ids`).
- ⚠️ IDs dos 3 PDVs (`Local`, `Mercado Libre`, `Tiendanube`): só com a key. O app vai guardá-los
  em configuração (tela Admin), não fixos no código.

## 2. Linhas da venda

- `GET /api/v1/sales/{id}` devolve `items: array<object>`, mas **o OpenAPI não tipa os campos do item**
  (`additionalProperties: {}`); no SDK o tipo é `Array<{[k: string]: any}>`.
- Pistas fortes de outros endpoints da mesma API:
  - devolução (`POST /sales/{id}/returns`) referencia `sale_item_id`, `product_id`, `warehouse_id`, `quantity`;
  - criação (`normalized_sale.items`) devolve `product_id`, `product_name`, `sku`, `warehouse_id`, `name`,
    `product_type`, `quantity`, `unit_price`;
  - linhas de pedido têm `id`, `product_id`, `product_name`, `sku`, `variant_options`, `option_names`, `quantity`.
- Logo, o esperado é: `id`, `product_id`, `sku`, `name`/`product_name`, `product_type`, `quantity`,
  `variant_options`. ⚠️ Confirmar com o probe.
- `quantity` é `number` (aceita decimais) → o app deve rejeitar/alertar quantidade não inteira.
- **Linha de frete**: ML e Tiendanube podem adicionar um renglón `ENVIO` (serviço, IVA 21%).
  Linhas com `product_type = service` (ou sem `product_id`) **não entram na separação**.
- **Variantes**: cada variante é um produto vendável com `id`, `sku` e `barcode` próprios
  (`variant_group_id` agrupa). A linha da venda aponta para a variante → nada especial a fazer.

## 3. Combos e kits

`GET /api/v1/products/{product_id}` **devolve os componentes**:

```text
product_type: "product" | "service" | "combo" | "kit"
components: [{ product_id, name, sku, quantity }]
```

Também `GET /api/v1/products?skus[]=2001020082` (até 100 SKUs exatos por chamada, case-insensitive)
e `ids[]=` — ótimos para sync em lote. A listagem também inclui `components`.

Diferença importante no La Pyme:

| Tipo | Estoque | Para o app |
|---|---|---|
| **Combo** | sem estoque próprio; a venda baixa os componentes | **expandir** nos componentes |
| **Kit** | estoque próprio (precisa ser "armado" antes) | no La Pyme é físico; **no seu caso o "KIT" de pneus não é físico** |

- Regras de aninhamento do La Pyme: um combo pode conter produtos simples **e kits** (um nível);
  kit não contém kit nem combo. Portanto a expansão tem no máximo 2 níveis (combo → kit → simples).
- ⚠️ O SKU 2001020082 (`KIT 140/70-17 + 110/70-17 …`) provavelmente está cadastrado como **combo**
  (o nome "KIT" é comercial). Confirmar com o probe. **Decisão proposta**: expandir `combo` sempre e
  `kit` também (configurável), já que nenhum "kit" de vocês é uma caixa física.
- ⚠️ Não está documentado se o item de uma venda de combo traz a composição. A doc de relatórios diz
  que o desglose de componentes usa a **receta atual** — por isso o snapshot da composição no momento
  da importação (regra crítica 3) é obrigatório no nosso lado.

## 4. SKU e código de barras

- Produto: `sku: string` (obrigatório, único), `barcode: string | null` (o EAN vai aqui),
  `supplier_sku` (SKU do fornecedor), `sku_reference_ambiguous: boolean`.
- Webhook `product.updated` informa `changed_fields` (inclui `sku` e `barcode`) → atualizar cache.
- Busca textual (`query`) também casa por código de barras, mas para resolver um código bipado o app
  usa o **cache local** (EAN → SKU), sem chamar a API.

## 5. Nº do pedido ML/Tiendanube e comprador

```text
integration: {
  source:       string | null   // origem (ML / Tiendanube)  ⚠️ valores exatos a confirmar
  external_id:  string | null   // id do pedido/carrinho no marketplace
  account:      { name } | null // conta do VENDEDOR no ML / nome da loja TN (não é o comprador)
  shipping:     { id, method, logistic_type } | null  // envio vinculado
}
```

- `integration.shipping` pode chegar `null` e ser preenchido depois → gera `sale.updated`.
  O `shipping.id` é o nº que aparece na etiqueta do ML — **útil para conferir a etiqueta no despacho**.
- `logistic_type` (ML): `fulfillment`, `cross_docking`, `xd_drop_off`, `drop_off`, `self_service`, `turbo`.
  ⚠️ Vendas `fulfillment` (Full) são despachadas pelo próprio ML — provavelmente devem ser ignoradas
  na separação. Preciso da sua confirmação.
- **Carrinho do ML**: várias publicações pagas juntas viram **uma única venda** no La Pyme.
- **Comprador**: `customer` (objeto não tipado na doc). ⚠️ Confirmar o campo do nome com o probe.
  Em ML, se o comprador não carregou dados fiscais, a venda vai para "Consumidor Final" — o nome pode
  vir genérico.
- Também existem `metafields` (campos personalizados de venda) e `notes`, se precisar de um fallback.

## 6. Cancelamento, devolução, nota de crédito

- **Venda não tem status "cancelada"** na API. O cancelamento aparece como **outra venda**:
  uma nota de crédito, com `document.semantic_category = "credit_note"` e
  `reverses_voucher` apontando para o comprovante original.
- Chega por `sale.created` (o evento cobre "venta o nota de crédito o débito") e também aparece no
  `GET /sales` (dá para filtrar no sync).
- ⚠️ O schema de `reverses_voucher` só documenta `semantic_category`; o **id da venda original**
  deve estar nas propriedades extras. Confirmar com o probe (sem isso, casamos por `integration.external_id`).
- Devolução parcial (reclamo ML com devolução de parte) gera nota de crédito parcial → também
  manda para `com_problema` (decisão humana).
- **Lacunas que o app não consegue ver** (sem API do ML/TN):
  - ML: "se o Mercado Libre cobre o reembolso, não se gera devolução" → **nenhum evento no La Pyme**.
  - Venda **sem fatura** (pendente) cancelada no marketplace: não fica claro se gera algo.
  - Mitigação: o operador confere o pedido no painel do ML ao imprimir a etiqueta; deixar documentado.

## 7. Webhooks

- Eventos (catálogo autoritativo em `GET /api/v1/webhook-event-types`):
  `sale.created`, `sale.updated`, `product.created`, `product.updated`
  (+ `order.*`, `fulfillment.created`, `webhook_endpoint.disabled`, `webhook.test`).
- **Nós usamos**: `sale.created`, `sale.updated`, `product.created`, `product.updated`.
- Payload (versão `2026-12-03`, padrão):

  ```json
  { "id": "<event uuid>", "type": "sale.created", "api_version": "2026-12-03",
    "created": "...", "organization_id": "...",
    "data": { "object": { /* = GET /api/v1/sales/{id} */ }, "changed_fields": [] } }
  ```

  `data.object` é o estado **no momento da entrega** (não do evento). Se o recurso sumiu:
  `{ id, object, deleted: true }`.
- Headers: `La-Pyme-Event-Id`, `La-Pyme-Event-Type`, `La-Pyme-Signature`.
- **Assinatura**: `La-Pyme-Signature: t=<unix>,v1=<hex>`; `v1 = HMAC_SHA256(secret, "<t>.<raw_body>")`;
  comparar com `timingSafeEqual` sobre o **corpo cru**. Vamos também rejeitar `t` com mais de 5 min de diferença
  (anti-replay; a doc não exige, mas é seguro).
- Entrega: pelo menos uma vez, **sem ordem garantida**, retry com backoff em qualquer não-2xx/timeout.
  → responder 2xx logo após persistir, deduplicar por `id`, processar em background,
    e **reler a venda** via `GET` antes de decidir (o payload pode estar desatualizado).
- **Criação do endpoint**: exige permissão `webhooks:write`. Como o app é só-leitura, **você cria o
  webhook uma vez pela tela** Configuración > Integraciones > API > Webhooks, e cola o
  `signing_secret` (mostrado uma única vez) em `LAPYME_WEBHOOK_SECRET`.

## 8. Etiquetas e metadados (escrita) — **fora do escopo**

Você definiu que o app é **somente leitura** no La Pyme, então a seção 9 do prompt (write-back) sai.
Registro só para referência futura:

- `POST /api/v1/sales/tags/apply` `{ entity_ids[], add_tag_ids[], remove_tag_ids[] }` (tags por UUID,
  criadas com `POST /api/v1/tags`).
- `PATCH /api/v1/sales/{id}` aceita `notes`, `metafields[{key,value}]`, `integration_*`, etc., com
  `Idempotency-Key`.
- Leitura das tags/metafields já vem na venda (`tags[]`, `metafields[]`).

## 9. Sync periódico (segurança)

- `GET /api/v1/sales?date_from=<ontem>&date_to=<hoje>&fields=id,document,customer,integration,items,reversesVoucher,audit,tags&limit=…`
- **Não existe filtro `updated_since`**; o filtro de data é por `invoiceDate`/`dueDate` (granularidade dia).
  Uma janela de 2 dias a cada 2 min ≈ poucas páginas → ~30–60 req/h, bem abaixo do limite de 5000/h.
- Produtos: sync completo diário (`GET /products?is_active=true`, paginado) + webhooks `product.*`.

## 10. SDK `lapyme` (0.3.1, maio/2026)

- Gerado (Speakeasy), cobre vendas, produtos, PDVs, tags, pedidos.
- **Não cobre webhooks** nem tipa `items`/`customer` da venda; está atrás da API atual
  (ex.: `skus[]` na listagem de produtos). Proposta: usar um **cliente `fetch` fino e tipado** só com os
  ~5 GETs que precisamos (com retry em 429/503) — menos dependência e menos memória. Se preferir manter o SDK,
  funciona também; só os tipos das vendas ficam `any`.

## Pendências (precisam de dados reais)

| # | Pergunta | Como confirmar |
|---|---|---|
| 1 | Campo do PDV na venda + IDs dos 3 PDVs | probe |
| 2 | Campos exatos de `items[]` | probe |
| 3 | `product_type` do SKU 2001020082 (combo ou kit) e seus `components` | probe |
| 5 | Valores de `integration.source`; campo do nome em `customer` | probe |
| 6 | Id da venda original em `reverses_voucher` | probe (precisa existir uma NC recente) |

`scripts/probe-lapyme.ts` faz **somente GETs** e imprime a estrutura com dados pessoais mascarados:

```bash
LAPYME_API_KEY=... bun scripts/probe-lapyme.ts
```
