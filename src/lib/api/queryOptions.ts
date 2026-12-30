import { getProducts, PRODUCTS_PAGE_SIZE } from "@/lib/api/endpoints/products";
import { getReviews, REVIEWS_PAGE_SIZE } from "@/lib/api/endpoints/reviews";
import { queryKeys } from "@/lib/constants/query";
import type { ProductListQuery, ReviewsQuery } from "@/types/api.types";

// Not a client module: pages prefetch these on the server under the same keys the hooks read in the browser.

type PageContext = { pageParam: number; signal: AbortSignal };

export function productListOptions(filters: Omit<ProductListQuery, "page"> = {}) {
  const query = { ...filters, pageSize: filters.pageSize ?? PRODUCTS_PAGE_SIZE };
  return {
    queryKey: queryKeys.products(query),
    queryFn: ({ pageParam, signal }: PageContext) => getProducts({ ...query, page: pageParam }, signal),
    initialPageParam: 1,
  };
}

export function productPageOptions(query: ProductListQuery = {}) {
  const page = { page: 1, ...query };
  return {
    queryKey: queryKeys.products(page),
    queryFn: ({ signal }: { signal: AbortSignal }) => getProducts(page, signal),
  };
}

export function reviewListOptions(filters: Omit<ReviewsQuery, "page"> = {}) {
  const query = { ...filters, pageSize: filters.pageSize ?? REVIEWS_PAGE_SIZE };
  return {
    queryKey: queryKeys.reviews(query),
    queryFn: ({ pageParam, signal }: PageContext) => getReviews({ ...query, page: pageParam }, signal),
    initialPageParam: 1,
  };
}

/** The lists on the home page. */
export const HOME_LISTS = {
  newArrivals: { sort: "newest", pageSize: 8 },
  browseAll: { sort: "newest" },
  reviews: { pageSize: 6 },
} as const;
