import type { Metadata } from "next";
import { dehydrate, HydrationBoundary } from "@tanstack/react-query";
import { CatalogExperience } from "@/components/product/CatalogExperience";
import { findCategoryBySlug } from "@/lib/api/endpoints/categories";
import { loadNavigation, prefetchCatalog, type PageSearchParams } from "@/lib/catalog";

type Props = { params: Promise<{ slug: string; subSlug: string }>; searchParams: PageSearchParams };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug, subSlug } = await params;
  const { categories } = await loadNavigation();
  const parent = findCategoryBySlug(categories, slug);
  const child = findCategoryBySlug(categories, subSlug);
  return {
    title: child && parent ? `${child.name} · ${parent.name}` : (child?.name ?? "القسم"),
    description: child ? `${child.productCount} قطعة في ${child.name} من ريفال.` : "مجموعة مختارة بعناية من ريفال.",
    openGraph: child ? { images: [child.imageUrl] } : undefined,
  };
}

export default async function SubCategoryPage({ params, searchParams }: Props) {
  const { slug, subSlug } = await params;
  const queryClient = await prefetchCatalog(searchParams, subSlug);
  return (
    <HydrationBoundary state={dehydrate(queryClient)}>
      <CatalogExperience categorySlug={slug} subCategorySlug={subSlug} />
    </HydrationBoundary>
  );
}
