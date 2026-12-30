"use client";

import { Check, Facebook, Link2, MessageCircle, Share2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { ROUTES } from "@/lib/constants/routes";
import styles from "./ShareButton.module.css";

/** Shares the direct link of one product: copy, WhatsApp, Facebook, or the phone's own share sheet. */
export function ShareButton({ productId, title }: { productId: string; title: string }) {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") setOpen(false); };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("pointerdown", onPointer); document.removeEventListener("keydown", onKey); };
  }, [open]);

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 2500);
    return () => window.clearTimeout(timer);
  }, [copied]);

  // Built without the current query string, so nothing about the visitor travels with the link.
  const url = open ? `${window.location.origin}${ROUTES.product(productId)}` : "";

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      // In-app browsers (Facebook, Instagram) may block the clipboard API.
      field.current?.select();
      if (!document.execCommand("copy")) return;
    }
    setCopied(true);
  };

  return (
    <div className={styles.root} ref={root}>
      <button type="button" className={styles.trigger} onClick={() => setOpen((value) => !value)} aria-expanded={open} aria-haspopup="dialog" aria-label="مشاركة المنتج" title="مشاركة المنتج">
        <Share2 size={19} />
      </button>
      {open && (
        <div className={styles.panel} role="dialog" aria-label="مشاركة المنتج">
          <input ref={field} className={styles.url} value={url} readOnly dir="ltr" aria-label="رابط المنتج" onFocus={(event) => event.target.select()} />
          <button type="button" className={styles.copy} onClick={() => void copy()}>
            {copied ? <Check size={16} /> : <Link2 size={16} />} <span aria-live="polite">{copied ? "تم نسخ الرابط" : "نسخ الرابط"}</span>
          </button>
          <div className={styles.targets}>
            <a href={`https://wa.me/?text=${encodeURIComponent(`${title}\n${url}`)}`} target="_blank" rel="noreferrer"><MessageCircle size={16} /> واتساب</a>
            <a href={`https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(url)}`} target="_blank" rel="noreferrer"><Facebook size={16} /> فيسبوك</a>
            {"share" in navigator && (
              <button type="button" onClick={() => void navigator.share({ title, url }).catch(() => undefined)}><Share2 size={16} /> المزيد</button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
