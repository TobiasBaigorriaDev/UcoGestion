CREATE INDEX sales_report_event_scope_idx
  ON sales (organization_id, branch_id, (coalesce(occurred_at, confirmed_at)), id);
--> statement-breakpoint
CREATE INDEX sale_items_report_sale_idx
  ON sale_items (organization_id, sale_id, item_id) WHERE item_type = 'PRODUCT';
--> statement-breakpoint
CREATE INDEX inventory_movements_report_balance_idx
  ON inventory_movements (organization_id, item_id, branch_id, occurred_at) INCLUDE (delta);
