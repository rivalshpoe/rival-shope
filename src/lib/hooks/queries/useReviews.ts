"use client";

import { useMemo } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import { reviewListOptions } from "@/lib/api/queryOptions";
import { STALE_TIMES } from "@/lib/constants/query";
import type { ApiListData, Review, ReviewsQuery } from "@/types/api.types";

/** Approved reviews, optionally scoped to one product. Infinite for "show more". */
export function useReviews(query: Omit<ReviewsQuery, "page"> = {}, options: { enabled?: boolean } = {}) {
  const result = useInfiniteQuery({
    ...reviewListOptions(query),
    getNextPageParam: (lastPage: ApiListData<Review>) =>
      lastPage.pagination.page < lastPage.pagination.totalPages ? lastPage.pagination.page + 1 : undefined,
    staleTime: STALE_TIMES.reviews,
    enabled: options.enabled ?? true,
  });
  const items = useMemo(() => result.data?.pages.flatMap((page) => page.items) ?? [], [result.data]);
  const totalItems = result.data?.pages.at(-1)?.pagination.totalItems ?? 0;
  const averageRating = items.length
    ? Math.round((items.reduce((sum, review) => sum + review.rating, 0) / items.length) * 10) / 10
    : 0;
  return { ...result, items, totalItems, averageRating };
}
