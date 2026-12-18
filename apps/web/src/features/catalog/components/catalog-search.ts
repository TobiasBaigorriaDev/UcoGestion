function normalizeSearch(value: string): string {
  return value.trim().toLocaleLowerCase('es').normalize('NFD').replace(/\p{M}/gu, '');
}

export function filterCatalogItems<T extends { name: string; sku: string | null; barcode: string | null }>(items: T[], query: string): T[] {
  const normalizedQuery = normalizeSearch(query);
  return items.filter((item) => [item.name, item.sku, item.barcode].some((value) => value !== null && normalizeSearch(value).includes(normalizedQuery)));
}
