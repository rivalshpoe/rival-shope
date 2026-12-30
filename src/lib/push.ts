import { getPushConfig, reportPushProblem, sendTestPush, subscribePush, unsubscribePush } from "@/lib/api/endpoints/adminPush";
import { AppError } from "@/lib/api/errors";
import { isMockApi } from "@/lib/mock/adapter";

const SW_URL = "/mgmt-portal-x7k9/sw.js";
const SW_SCOPE = "/mgmt-portal-x7k9/";

/** `ios-install`: iPhone only allows push once the dashboard is on the home screen. */
export type PushState = "unsupported" | "ios-install" | "unavailable" | "denied" | "off" | "on";

/** Where turning notifications on stopped. Everything but `server` happens inside the browser. */
export type PushStep = "worker" | "subscribe" | "server";

export class PushActivationError extends Error {
  constructor(readonly step: PushStep, readonly reason: unknown) {
    super(`push activation failed at ${step}`);
    this.name = "PushActivationError";
  }

  /** Short code the shop owner can read out, e.g. `subscribe-AbortError`. */
  get code(): string {
    const { reason } = this;
    return `${this.step}-${reason instanceof AppError ? reason.code : reason instanceof Error ? reason.name : "Unknown"}`;
  }
}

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
  // Prepared before the click, so a slow phone does not have to install it while the user waits.
  void registerWorker().catch(() => undefined);
  const subscription = await currentSubscription();
  if (!subscription || Notification.permission !== "granted" || !usesKey(subscription, publicKey)) return "off";
  await subscribePush(subscription);
  return "on";
}

/** Must run from a click: browsers only show the permission prompt for a user gesture. */
export async function enablePush(): Promise<PushState> {
  const permission = await Notification.requestPermission();
  if (permission !== "granted") return permission === "denied" ? "denied" : "off";
  try {
    const { publicKey } = await getPushConfig().catch(failedAt("server"));
    if (!publicKey) return "unavailable";
    const subscription = await subscribeWithRetry(publicKey);
    await subscribePush(subscription).catch(failedAt("server"));
    return "on";
  } catch (error) {
    if (error instanceof PushActivationError && error.step !== "server") void reportPushProblem(error.step, describe(error.reason)).catch(() => undefined);
    throw error;
  }
}

const failedAt = (step: PushStep) => (reason: unknown): never => {
  throw new PushActivationError(step, reason);
};

const describe = (reason: unknown) => (reason instanceof Error ? `${reason.name}: ${reason.message}` : String(reason)).slice(0, 300);

/** Android's push service often refuses the first request ("push service error"); a second try often works. */
async function subscribeWithRetry(publicKey: string): Promise<PushSubscription> {
  try {
    return await subscribe(publicKey);
  } catch (error) {
    // It already waited long enough; asking again would only double the wait.
    if (error instanceof PushActivationError && error.reason instanceof DOMException && error.reason.name === "TimeoutError") throw error;
    // The worker stays registered: removing it would also cancel the subscription made right after.
    await new Promise((resolve) => setTimeout(resolve, 2_000));
    return subscribe(publicKey);
  }
}

async function subscribe(publicKey: string): Promise<PushSubscription> {
  const registration = await registerWorker().catch(failedAt("worker"));
  const { pushManager } = registration;
  const attempt = async () => {
    const existing = await pushManager.getSubscription();
    if (existing && usesKey(existing, publicKey)) return existing;
    await existing?.unsubscribe();
    return pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) });
  };
  return withTimeout(attempt(), 25_000).catch(failedAt("subscribe"));
}

/** Older mobile browsers only accept the key as bytes. */
function keyBytes(publicKey: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(publicKey.replace(/-/g, "+").replace(/_/g, "/")), (char) => char.charCodeAt(0));
}

/** Registers the worker and waits until it is active, which subscribing requires. */
async function registerWorker(): Promise<ServiceWorkerRegistration> {
  const registration = await withTimeout(navigator.serviceWorker.register(SW_URL, { scope: SW_SCOPE, updateViaCache: "none" }), 25_000);
  const worker = registration.active ? null : (registration.installing ?? registration.waiting);
  if (!worker) return registration;
  await withTimeout(
    new Promise<void>((resolve, reject) => {
      const check = () => {
        if (worker.state === "activated") resolve();
        else if (worker.state === "redundant") reject(new DOMException("service worker was discarded", "InvalidStateError"));
      };
      worker.addEventListener("statechange", check);
      check();
    }),
    25_000,
  );
  return registration;
}

/** Some phones never answer when their push service is missing, which would leave the button spinning. */
function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new DOMException(`no answer after ${ms / 1000}s`, "TimeoutError")), ms);
  });
  return Promise.race([work, timeout]).finally(() => clearTimeout(timer));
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
