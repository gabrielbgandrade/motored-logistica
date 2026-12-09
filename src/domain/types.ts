export type ProductType = "product" | "service" | "combo" | "kit";

export interface Component {
  product_id: string;
  sku: string;
  qty: number;
}

/** Produto como o app o conhece (products_cache). */
export interface ProductInfo {
  id: string;
  sku: string;
  ean: string | null;
  name: string;
  measure: string | null;
  brand: string | null;
  productType: ProductType;
  components: Component[];
  isActive: boolean;
}

/** Linha de venda já normalizada (independe do formato do La Pyme). */
export interface SaleLine {
  saleItemId: string | null;
  productId: string | null;
  sku: string | null;
  name: string;
  qty: number;
  productType: string | null;
}

export type Channel = "local" | "mercadolibre" | "tiendanube";

export type OrderStatus =
  | "a_separar"
  | "separado"
  | "despachado"
  | "conferido"
  | "entregue"
  | "com_problema"
  | "archivado";
