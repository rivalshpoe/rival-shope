import type { Metadata } from "next";
import { dehydrate, HydrationBoundary } from "@tanstack/react-query";
import { CatalogExperience } from "@/components/product/CatalogExperience";
import { findCategoryBySlug } from "@/lib/api/endpoints/categories";
import { loadNavigation, prefetchCatalog, type PageSearchParams } from "@/lib/catalog";

type Props = { params: Promise<{ slug: string }>; searchParams: PageSearchParams };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const { categories } = await loadNavigation();
  const category = findCategoryBySlug(categories, slug);
  return {
    title: category?.name ?? "القسم",
    description: category ? `${category.productCount} قطعة مختارة بعناية في ${category.name} من ريفال.` : "مجموعة مختارة بعناية من ريفال.",
    openGraph: category ? { images: [category.imageUrl] } : undefined,
  };
}

export default async function CategoryPage({ params, searchParams }: Props) {
  const { slug } = await params;
  const queryClient = await prefetchCatalog(searchParams, slug);
  return (
    <HydrationBoundary state={dehydrate(queryClient)}>
      <CatalogExperience categorySlug={slug} />
    </HydrationBoundary>
  );
}
