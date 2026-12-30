import { getPushConfig, sendTestPush, subscribePush, unsubscribePush } from "@/lib/api/endpoints/adminPush";
import { isMockApi } from "@/lib/mock/adapter";

const SW_URL = "/mgmt-portal-x7k9/sw.js";
const SW_SCOPE = "/mgmt-portal-x7k9/";

/** `ios-install`: iPhone only allows push once the dashboard is on the home screen. */
export type PushState = "unsupported" | "ios-install" | "unavailable" | "denied" | "off" | "on";

const isSupported = () =>
  typeof window !== "undefined" && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

async function currentSubscription(): Promise<PushSubscription | null> {
  if (!isSupported()) return null;
  const registration = await navigator.serviceWorker.getRegistration(SW_SCOPE);
  return (await registration?.pushManager.getSubscription()) ?? null;
}

/** Compares the raw key bytes: a subscription made with another VAPID key can never receive our pushes. */
function usesKey(subscription: PushSubscription, publicKey: string): boolean {
  const key = subscription.options.applicationServerKey;
  if (!key) return false;
  const encoded = btoa(String.fromCharCode(...new Uint8Array(key))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  return encoded === publicKey;
}

/** Reads this device's state and re-registers an existing subscription, in case the server lost it. */
export async function syncPush(): Promise<PushState> {
  if (isMockApi) return "unavailable";
  if (!isSupported()) return /iPhone|iPad/.test(navigator.userAgent) ? "ios-install" : "unsupported";
  const { enabled, publicKey } = await getPushConfig();
  if (!enabled || !publicKey) return "unavailable";
  if (Notification.permission === "denied") return "denied";
  const subscription = await currentSubscription();
  if (!subscription || Notification.permission !== "granted" || !usesKey(subscription, publicKey)) return "off";
  await subscribePush(subscription);
  return "on";
}

/** Must run from a click: browsers only show the permission prompt for a user gesture. */
export async function enablePush(): Promise<PushState> {
  const permission = await Notification.requestPermission();
  if (permission !== "granted") return permission === "denied" ? "denied" : "off";
  const { publicKey } = await getPushConfig();
  if (!publicKey) return "unavailable";

  await navigator.serviceWorker.register(SW_URL, { scope: SW_SCOPE, updateViaCache: "none" });
  const registration = await activeRegistration();
  let subscription = await registration.pushManager.getSubscription();
  if (subscription && !usesKey(subscription, publicKey)) {
    await subscription.unsubscribe();
    subscription = null;
  }
  subscription ??= await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: publicKey });
  await subscribePush(subscription);
  return "on";
}

/** `serviceWorker.ready` waits for a worker that controls this URL, which the dashboard always is. */
function activeRegistration(): Promise<ServiceWorkerRegistration> {
  return Promise.race([
    navigator.serviceWorker.ready,
    new Promise<never>((_, reject) => setTimeout(() => reject(new Error("service worker timeout")), 15_000)),
  ]);
}

export async function disablePush(): Promise<void> {
  const subscription = await currentSubscription();
  if (!subscription) return;
  const { endpoint } = subscription;
  // Local first: once the browser drops the endpoint, the server's next push gets 410 and cleans up by itself.
  await subscription.unsubscribe();
  await unsubscribePush(endpoint);
}

export async function testPush(): Promise<void> {
  const subscription = await currentSubscription();
  if (!subscription) throw new Error("not subscribed");
  await sendTestPush(subscription.endpoint);
}
