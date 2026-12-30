"use client";

import { useSyncExternalStore } from "react";
import { getDeviceFingerprint } from "@/lib/utils/deviceFingerprint";

export function useDeviceFingerprint(): string | null {
  return useSyncExternalStore(
    () => () => undefined,
    getDeviceFingerprint,
    () => null,
  );
}
