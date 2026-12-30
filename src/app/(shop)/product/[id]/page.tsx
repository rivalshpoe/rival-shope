import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { cache } from "react";
import { ProductDetails } from "@/components/product/ProductDetails";
import { getEffectivePrice, getProduct } from "@/lib/api/endpoints/products";
import { isNotFoundError } from "@/lib/api/errors";
import { ROUTES } from "@/lib/constants/routes";
import type { ProductDetails as ProductDetailsData } from "@/types/api.types";

type Props = { params: Promise<{ id: string }> };

export const revalidate = 60;

/** `null` = not found; `undefined` = temporarily unavailable (client will retry). */
const loadProduct = cache(async (id: string): Promise<ProductDetailsData | null | undefined> => {
  try {
    return await getProduct(id);
  } catch (error) {
    return isNotFoundError(error) ? null : undefined;
  }
});

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id } = await params;
  const product = await loadProduct(id);
  if (!product) return { title: "تفاصيل المنتج", description: "اكتشفي تفاصيل هذه القطعة المختارة من ريفال." };
  const primary = product.images.find((image) => image.isPrimary) ?? product.images[0];
  const url = ROUTES.product(product.id);
  const description = product.description.split("\n")[0].slice(0, 160);
  // The card Facebook, WhatsApp and Instagram show for a shared product link.
  return {
    title: product.title,
    description,
    alternates: { canonical: url },
    openGraph: {
      type: "website",
      siteName: "Rival | ريفال",
      locale: "ar_PS",
      url,
      title: product.title,
      description: description || "اكتشفي تفاصيل هذه القطعة المختارة من ريفال.",
      images: primary ? [{ url: primary.url, alt: product.title }] : undefined,
    },
    twitter: { card: "summary_large_image" },
  };
}

export default async function ProductPage({ params }: Props) {
  const { id } = await params;
  const product = await loadProduct(id);
  if (product === null) notFound();

  const schema = product
    ? {
        "@context": "https://schema.org",
        "@type": "Product",
        name: product.title,
        image: product.images.map((image) => image.url),
        description: product.description,
        brand: product.brand ? { "@type": "Brand", name: product.brand.name } : undefined,
        offers: {
          "@type": "Offer",
          priceCurrency: "ILS",
          price: getEffectivePrice(product),
          availability: product.stock > 0 || product.sizes.some((size) => size.inStock) ? "https://schema.org/InStock" : "https://schema.org/OutOfStock",
        },
      }
    : null;

  return (
    <>
      <ProductDetails id={id} initialProduct={product ?? undefined} />
      {schema && <script type="application/ld+json">{JSON.stringify(schema).replace(/</g, "\\u003c")}</script>}
    </>
  );
}
