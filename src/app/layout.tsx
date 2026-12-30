import type { Metadata, Viewport } from "next";
import { Noto_Kufi_Arabic, Cormorant_Garamond } from "next/font/google";
import localFont from "next/font/local";
import { SITE_URL } from "@/lib/constants/routes";
import { QueryProvider } from "@/providers/QueryProvider";
import "./globals.css";

/**
 * Noto Kufi Arabic cut down to the letters, marks and digits that Arabic text uses: 14 KB instead of 124 KB.
 * Made with `subset-font` from the Google file (weights 400–700). `unicode-range` must list exactly what is inside it.
 */
const arabicCore = localFont({
  src: "./fonts/noto-kufi-arabic-core.woff2",
  variable: "--font-arabic-core",
  display: "swap",
  weight: "400 700",
  adjustFontFallback: false,
  declarations: [{
    prop: "unicode-range",
    value: "U+60C, U+61B, U+61F, U+621-63A, U+640-655, U+660-66C, U+670-671, U+67E, U+686, U+698, U+6A4, U+6A9, U+6AF, U+6CC, U+200C-200E",
  }],
});

/** The full font: only downloaded when a page has Latin text or a rarer letter. */
const arabic = Noto_Kufi_Arabic({
  subsets: ["arabic"],
  preload: false,
  variable: "--font-arabic",
  display: "swap",
  weight: ["400", "500", "600", "700"],
});

const display = Cormorant_Garamond({
  subsets: ["latin"],
  preload: false,
  variable: "--font-display",
  display: "swap",
  weight: ["400", "500", "600"],
});

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: { default: "Rival | ريفال", template: "%s | Rival" },
  description: "وجهتك المختارة بعناية لأناقة نسائية استثنائية.",
  icons: { icon: "/brand/rival-monogram.svg" },
  openGraph: {
    title: "Rival | ريفال",
    description: "تفاصيل استثنائية، مختارة لكِ.",
    locale: "ar_PS",
    type: "website",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#0a0908",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="ar" dir="rtl" className={`${arabicCore.variable} ${arabic.variable} ${display.variable}`}>
      <body><QueryProvider>{children}</QueryProvider></body>
    </html>
  );
}
