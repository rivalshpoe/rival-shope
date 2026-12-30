import { dehydrate, HydrationBoundary } from "@tanstack/react-query";
import { CartDrawer } from "@/components/cart/CartExperience";
import { Footer } from "@/components/layout/Footer";
import { Header } from "@/components/layout/Header";
import { ShopProvider } from "@/components/layout/ShopProvider";
import { WhatsAppButton } from "@/components/layout/WhatsAppButton";
import { QuickViewModal } from "@/components/product/ProductCard";
import { loadNavigation } from "@/lib/catalog";

export const revalidate = 300;

export default async function ShopLayout({ children }: { children: React.ReactNode }) {
  const { queryClient } = await loadNavigation();
  return (
    <HydrationBoundary state={dehydrate(queryClient)}>
      <ShopProvider>
        <div className="shop-shell">
          <Header />
          <main className="shop-main" id="main">{children}</main>
          <Footer />
        </div>
        <WhatsAppButton />
        <CartDrawer />
        <QuickViewModal />
      </ShopProvider>
    </HydrationBoundary>
  );
}
