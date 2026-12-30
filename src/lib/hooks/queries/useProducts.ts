"use client";

import { useMemo } from "react";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { productListOptions, productPageOptions } from "@/lib/api/queryOptions";
import { STALE_TIMES } from "@/lib/constants/query";
import type { ApiListData, ProductListItem, ProductListQuery } from "@/types/api.types";

type ListFilters = Omit<ProductListQuery, "page">;

/**
 * Infinite product list (10 per page) for "load more" UIs.
 * Exposes flattened `items`, `totalItems` and a 0–100 `progress` for the progress bar.
 */
export function useProducts(filters: ListFilters = {}, options: { enabled?: boolean } = {}) {
  const query = useInfiniteQuery({
    ...productListOptions(filters),
    getNextPageParam: (lastPage: ApiListData<ProductListItem>) =>
      lastPage.pagination.page < lastPage.pagination.totalPages ? lastPage.pagination.page + 1 : undefined,
    staleTime: STALE_TIMES.products,
    enabled: options.enabled ?? true,
  });
  const items = useMemo(
    () => query.data?.pages.flatMap((page) => page.items) ?? [],
    [query.data],
  );
  const totalItems = query.data?.pages.at(-1)?.pagination.totalItems ?? 0;
  const progress = totalItems ? Math.min(100, Math.round((items.length / totalItems) * 100)) : 0;
  return { ...query, items, totalItems, progress };
}

/** A single page of products (for rails / related lists that never paginate). */
export function useProductPage(query: ProductListQuery = {}, options: { enabled?: boolean } = {}) {
  return useQuery({
    ...productPageOptions(query),
    staleTime: STALE_TIMES.products,
    enabled: options.enabled ?? true,
  });
}
