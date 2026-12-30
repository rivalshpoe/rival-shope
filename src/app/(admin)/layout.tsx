import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: { default: "إدارة Rival", template: "%s | Rival" },
  // The dashboard installs as its own app, separate from the store (src/app/manifest.ts).
  manifest: "/mgmt-portal-x7k9/manifest.webmanifest",
  appleWebApp: { capable: true, title: "إدارة ريفال" },
  icons: { icon: "/mgmt-portal-x7k9/icon-192.png", apple: "/mgmt-portal-x7k9/icon-maskable-512.png" },
  robots: { index: false, follow: false, nocache: true },
};

export const dynamic = "force-dynamic";
export const revalidate = 0;

export default function AdminGroupLayout({ children }: { children: ReactNode }) {
  return children;
}
