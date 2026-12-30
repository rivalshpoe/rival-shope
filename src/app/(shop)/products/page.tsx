import type { Metadata } from "next";
import { dehydrate, HydrationBoundary } from "@tanstack/react-query";
import { CatalogExperience } from "@/components/product/CatalogExperience";
import { prefetchCatalog, type PageSearchParams } from "@/lib/catalog";

export const metadata: Metadata = {
  title: "المتجر",
  description: "تصفّحي جميع اختيارات ريفال: حقائب، نظارات، مشدات كولومبية، إكسسوارات وحرير.",
};

export default async function ProductsPage({ searchParams }: { searchParams: PageSearchParams }) {
  const queryClient = await prefetchCatalog(searchParams);
  return (
    <HydrationBoundary state={dehydrate(queryClient)}>
      <CatalogExperience />
    </HydrationBoundary>
  );
}
