import type { PolicyKey } from "@/types/api.types";

/** Public address of the store, used in link previews and the sitemap. */
export const SITE_URL = "https://rival-shope.com";

export const POLICY_ROUTES: Record<PolicyKey, string> = {
  order: "/order-policy",
  cancellation: "/cancellation-policy",
  returns: "/exchange-policy",
  shipping: "/shipping-policy",
  privacy: "/privacy-policy",
};

export const ROUTES = {
  home: "/",
  products: "/products",
  search: "/search",
  cart: "/cart",
  checkout: "/checkout",
  wishlist: "/wishlist",
  compare: "/compare",
  adminLogin: "/mgmt-portal-x7k9",
  adminDashboard: "/mgmt-portal-x7k9/dashboard",
  category: (slug: string) => `/category/${encodeURIComponent(slug)}`,
  subCategory: (slug: string, subSlug: string) =>
    `/category/${encodeURIComponent(slug)}/${encodeURIComponent(subSlug)}`,
  brand: (slug: string) => `/products?brand=${encodeURIComponent(slug)}`,
  product: (id: string) => `/product/${encodeURIComponent(id)}`,
  policy: (key: PolicyKey) => POLICY_ROUTES[key],
  orderSuccess: (invoiceNumber: string) =>
    `/order-success/${encodeURIComponent(invoiceNumber)}`,
} as const;

/** Store contact number, as displayed. */
export const SUPPORT_PHONE_DISPLAY = "+972 56-961-5599";
export const WHATSAPP_SUPPORT_URL = "https://wa.me/972569615599";
