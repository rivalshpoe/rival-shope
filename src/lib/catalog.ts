import { cache } from "react";
import { getBrands } from "@/lib/api/endpoints/brands";
import { getCategories } from "@/lib/api/endpoints/categories";
import { productListOptions } from "@/lib/api/queryOptions";
import { queryKeys } from "@/lib/constants/query";
import { getQueryClient } from "@/providers/queryClient";
import type { ProductSort } from "@/types/api.types";

// Not a client module: used by the catalogue pages on the server and by CatalogExperience in the browser.

export const SORT_OPTIONS: { value: ProductSort; label: string }[] = [
  { value: "newest", label: "الأحدث" },
  { value: "bestselling", label: "الأكثر طلبًا" },
  { value: "priceAsc", label: "السعر: الأقل أولًا" },
  { value: "priceDesc", label: "السعر: الأعلى أولًا" },
];

/** What the address asks for; the server and the browser must read it the same way to share the prefetched list. */
export function readCatalogParams(params: { get(name: string): string | null }): { sort: ProductSort; brandSlug?: string } {
  const sort = params.get("sort");
  return {
    sort: SORT_OPTIONS.find((option) => option.value === sort)?.value ?? "newest",
    brandSlug: params.get("brand") || undefined,
  };
}

export type PageSearchParams = Promise<Record<string, string | string[] | undefined>>;

/**
 * Menu data for one request, shared by the shop layout, the page and its metadata. The layout sends it to the browser:
 * the header must start from the same data the server drew, or React throws the page away and draws it again.
 */
export const loadNavigation = cache(async () => {
  const queryClient = getQueryClient();
  const [categories] = await Promise.all([
    queryClient.fetchQuery({ queryKey: queryKeys.categories, queryFn: () => getCategories() }).catch(() => []),
    queryClient.prefetchQuery({ queryKey: queryKeys.brands, queryFn: () => getBrands() }),
  ]);
  return { queryClient, categories };
});

/** Puts the first products in the HTML, so phones show them before any script runs. Failures fall back to loading in the browser. */
export async function prefetchCatalog(searchParams: PageSearchParams, categorySlug?: string) {
  const [params, { categories }] = await Promise.all([searchParams, loadNavigation()]);
  const { sort, brandSlug } = readCatalogParams({
    get: (name) => {
      const value = params[name];
      return (Array.isArray(value) ? value[0] : value) ?? null;
    },
  });
  const queryClient = getQueryClient();
  if (!categorySlug || categories.some((category) => category.slug === categorySlug)) {
    await queryClient.prefetchInfiniteQuery(productListOptions({ categorySlug, brandSlug, sort }));
  }
  return queryClient;
}
