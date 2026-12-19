import type { PoolClient } from 'pg';
import type { QuantityUnit } from '@uconext/shared';

import { encodeCursor, type Cursor } from '../../core/validation/pagination.js';

export interface ProductSalesQuery {
  readonly from: string;
  readonly to: string;
  readonly branchId?: string | undefined;
  readonly search?: string | undefined;
  readonly limit: number;
  readonly cursor?: Cursor | undefined;
}

interface ProductTotals {
  readonly itemId: string;
  readonly name: string;
  readonly unit: QuantityUnit;
  readonly quantity: string;
  readonly count: string;
  readonly amount: string;
  readonly stock: string | null;
}

interface SalesPoint {
  readonly label: string;
  readonly count: string;
  readonly amount: string;
}

interface ProductOperation {
  readonly saleId: string;
  readonly branchId: string;
  readonly occurredAt: string;
  readonly cursorTime: string;
  readonly quantity: string;
  readonly amount: string;
}

export interface ProductSalesPage {
  readonly currency: string;
  readonly stockMode: 'historical' | 'current';
  readonly items: ProductTotals[];
  readonly points: SalesPoint[];
  readonly paymentMethods: { method: string; total: string }[];
  readonly nextCursor: string | null;
}

export interface ProductSalesDetail {
  readonly items: Omit<ProductOperation, 'cursorTime'>[];
  readonly points: (SalesPoint & { quantity: string })[];
  readonly nextCursor: string | null;
}

const boundsAndSales = `bounds AS (
  SELECT timezone, base_currency AS currency,
    $3::date::timestamp AT TIME ZONE timezone AS period_start,
    $4::date::timestamp AT TIME ZONE timezone AS period_end,
    CASE WHEN $4::date - $3::date = 1 THEN 'hour' ELSE 'day' END AS granularity
  FROM organizations WHERE id = $1
), scoped_sales AS (
  SELECT s.id, s.branch_id, s.total, coalesce(s.occurred_at, s.confirmed_at) AS happened_at,
    to_char(date_trunc(b.granularity, coalesce(s.occurred_at, s.confirmed_at) AT TIME ZONE b.timezone),
      CASE WHEN b.granularity = 'hour' THEN 'YYYY-MM-DD"T"HH24:MI' ELSE 'YYYY-MM-DD' END) AS bucket
  FROM sales s CROSS JOIN bounds b
  WHERE s.organization_id = $1 AND s.branch_id = ANY($2::uuid[])
    AND coalesce(s.occurred_at, s.confirmed_at) >= b.period_start
    AND coalesce(s.occurred_at, s.confirmed_at) < least(b.period_end, CURRENT_TIMESTAMP)
    AND NOT EXISTS (SELECT 1 FROM sale_cancellations c WHERE c.organization_id = $1 AND c.sale_id = s.id)
)`;

export async function readSalesByProduct(client: PoolClient, organizationId: string,
  branches: string[], query: ProductSalesQuery): Promise<ProductSalesPage> {
  const { rows: [result] } = await client.query<Omit<ProductSalesPage, 'nextCursor'>>(`WITH ${boundsAndSales},
  products AS (
    SELECT i.item_id, (array_agg(i.item_name ORDER BY s.happened_at DESC, s.id DESC, i.id DESC))[1] AS name,
      min(i.unit) AS unit, sum(i.quantity)::text AS quantity, count(DISTINCT s.id)::text AS count,
      sum(i.line_total) AS amount
    FROM scoped_sales s
    JOIN sale_items i ON i.organization_id = $1 AND i.sale_id = s.id AND i.item_type = 'PRODUCT'
    GROUP BY i.item_id
  ), product_page AS (
    SELECT * FROM products WHERE ($7::text IS NULL OR strpos(lower(name), lower($7)) > 0)
      AND ($5::uuid IS NULL OR (amount, item_id) < ($8::numeric, $5))
    ORDER BY amount DESC, item_id DESC LIMIT $6
  ), product_rows AS (
    SELECT p.item_id AS "itemId", p.name, p.unit, p.quantity, p.count, p.amount::text AS amount,
      CASE WHEN NOT ci.track_inventory THEN NULL
        WHEN b.period_end <= CURRENT_TIMESTAMP THEN coalesce((SELECT sum(m.delta)
          FROM inventory_movements m WHERE m.organization_id = $1 AND m.item_id = p.item_id
            AND m.branch_id = ANY($2::uuid[]) AND m.occurred_at < b.period_end), 0.000)::text
        ELSE (SELECT sum(bs.quantity)::text FROM branch_stocks bs
          WHERE bs.organization_id = $1 AND bs.item_id = p.item_id AND bs.branch_id = ANY($2::uuid[]))
      END AS stock
    FROM product_page p JOIN catalog_items ci ON ci.organization_id = $1 AND ci.id = p.item_id
    CROSS JOIN bounds b
  ), chart AS (
    SELECT bucket AS label, count(*)::text AS count, sum(total)::text AS amount
    FROM scoped_sales GROUP BY bucket
  ), payments AS (
    SELECT p.method, sum(p.applied_amount)::text AS total FROM scoped_sales s
    JOIN sale_payments p ON p.organization_id = $1 AND p.sale_id = s.id GROUP BY p.method
  )
  SELECT b.currency, CASE WHEN b.period_end <= CURRENT_TIMESTAMP THEN 'historical' ELSE 'current' END AS "stockMode",
    coalesce((SELECT jsonb_agg(p ORDER BY p.amount::numeric DESC, p."itemId" DESC) FROM product_rows p), '[]') AS items,
    coalesce((SELECT jsonb_agg(c ORDER BY c.label) FROM chart c), '[]') AS points,
    coalesce((SELECT jsonb_agg(p ORDER BY p.method) FROM payments p), '[]') AS "paymentMethods"
  FROM bounds b`, [organizationId, branches, query.from, query.to, query.cursor?.id ?? null, query.limit + 1, query.search ?? null,
    query.cursor?.sortValue ?? null]);
  if (!result) throw new Error('Product sales organization missing');
  const items = result.items.slice(0, query.limit);
  const last = items.at(-1);
  return { ...result, items, nextCursor: result.items.length > query.limit && last
    ? encodeCursor({ id: last.itemId, sortValue: last.amount }) : null };
}

export async function readProductSales(client: PoolClient, organizationId: string,
  branches: string[], itemId: string, query: ProductSalesQuery): Promise<ProductSalesDetail> {
  const { rows: [result] } = await client.query<{
    items: ProductOperation[]; points: ProductSalesDetail['points'];
  }>(`WITH ${boundsAndSales},
  operations AS (
    SELECT s.id, s.branch_id, s.happened_at, s.bucket, sum(i.quantity) AS quantity, sum(i.line_total) AS amount
    FROM scoped_sales s
    JOIN sale_items i ON i.organization_id = $1 AND i.sale_id = s.id
      AND i.item_id = $5 AND i.item_type = 'PRODUCT'
    GROUP BY s.id, s.branch_id, s.happened_at, s.bucket
  ), page AS (
    SELECT id AS "saleId", branch_id AS "branchId",
      to_char(happened_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "occurredAt",
      to_char(happened_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "cursorTime",
      quantity::text, amount::text
    FROM operations
    WHERE ($6::timestamptz IS NULL OR (happened_at, id) < ($6, $7::uuid))
    ORDER BY happened_at DESC, id DESC LIMIT $8
  ), chart AS (
    SELECT bucket AS label, count(*)::text AS count, sum(quantity)::text AS quantity, sum(amount)::text AS amount
    FROM operations GROUP BY bucket
  )
  SELECT coalesce((SELECT jsonb_agg(p ORDER BY p."cursorTime" DESC, p."saleId" DESC) FROM page p), '[]') AS items,
    coalesce((SELECT jsonb_agg(c ORDER BY c.label) FROM chart c), '[]') AS points`,
  [organizationId, branches, query.from, query.to, itemId, query.cursor?.sortValue ?? null,
    query.cursor?.id ?? null, query.limit + 1]);
  if (!result) throw new Error('Product sales query returned no data');
  const page = result.items.slice(0, query.limit);
  const last = page.at(-1);
  return { items: page.map(({ saleId, branchId, occurredAt, quantity, amount }) =>
    ({ saleId, branchId, occurredAt, quantity, amount })), points: result.points,
  nextCursor: result.items.length > query.limit && last ? encodeCursor({ id: last.saleId, sortValue: last.cursorTime }) : null };
}
