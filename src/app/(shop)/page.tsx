import { dehydrate, HydrationBoundary } from "@tanstack/react-query";
import { HomeExperience } from "@/components/home/HomeExperience";
import { HOME_LISTS, productListOptions, productPageOptions, reviewListOptions } from "@/lib/api/queryOptions";
import { getQueryClient } from "@/providers/queryClient";

export const revalidate = 60;

export default async function HomePage() {
  const queryClient = getQueryClient();
  // Best-effort prefetch: failures fall through to client-side fetching with ErrorState.
  await Promise.all([
    queryClient.prefetchQuery(productPageOptions(HOME_LISTS.newArrivals)),
    queryClient.prefetchInfiniteQuery(productListOptions(HOME_LISTS.browseAll)),
    queryClient.prefetchInfiniteQuery(reviewListOptions(HOME_LISTS.reviews)),
  ]);

  return (
    <HydrationBoundary state={dehydrate(queryClient)}>
      <HomeExperience />
    </HydrationBoundary>
  );
}
