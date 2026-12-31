import { getPushConfig, reportPushProblem, sendTestPush, subscribePush, unsubscribePush } from "@/lib/api/endpoints/adminPush";
import { AppError, isNotFoundError } from "@/lib/api/errors";
import { isMockApi } from "@/lib/mock/adapter";

const SW_URL = "/mgmt-portal-x7k9/sw.js";
const SW_SCOPE = "/mgmt-portal-x7k9/";

const PREFERENCE_KEY = "rival-admin-push";

/**
 * `ios-install`: iPhone only allows push once the dashboard is on the home screen.
 * `revoked`: it was on, then the phone withdrew the permission. Android 13+ keeps one permission per site and lets every
 * installed app of that site overwrite it, so opening the store's app without the permission also cancels the dashboard's alerts.
 */
export type PushState = "unsupported" | "ios-install" | "unavailable" | "denied" | "off" | "revoked" | "on";

/** Where turning notifications on stopped. Everything but `server` happens inside the browser. */
export type PushStep = "worker" | "subscribe" | "server";

/** `confirmed`: the phone itself answered that it received the alert. */
export interface PushTestResult {
  state: PushState;
  confirmed: boolean;
}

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

/** What this device should do, so a subscription the phone dropped is told apart from one the owner turned off. */
type Preference = "on" | "off" | "revoked";

function readPreference(): string | null {
  try {
    return window.localStorage.getItem(PREFERENCE_KEY);
  } catch {
    return null;
  }
}

function savePreference(value: Preference | null): void {
  try {
    if (value) window.localStorage.setItem(PREFERENCE_KEY, value);
    else window.localStorage.removeItem(PREFERENCE_KEY);
  } catch {
    // Storage is blocked: the device is treated as new on the next visit.
  }
}

/** One change at a time, also across tabs: two at once would register the same device twice. */
const exclusive = <T>(work: () => Promise<T>): Promise<T> =>
  navigator.locks ? (navigator.locks.request("rival-admin-push", work) as Promise<T>) : work();

function report(step: string, detail: string): void {
  const openedAs = window.matchMedia("(display-mode: standalone)").matches ? "app" : "browser";
  void reportPushProblem(step, `${detail} (permission: ${Notification.permission}, opened as: ${openedAs})`.slice(0, 300)).catch(() => undefined);
}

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

/** Reads this device's state and repairs it: a subscription lost by the server or dropped by the phone is made again. */
export async function syncPush(): Promise<PushState> {
  if (isMockApi) return "unavailable";
  if (!isSupported()) return /iPhone|iPad/.test(navigator.userAgent) ? "ios-install" : "unsupported";
  const { enabled, publicKey } = await getPushConfig();
  if (!enabled || !publicKey) return "unavailable";
  return exclusive(async () => {
    if (Notification.permission !== "granted") {
      if (readPreference() === "on") {
        savePreference("revoked");
        report("lost", "the phone withdrew the permission");
      }
      if (Notification.permission === "default") void registerWorker().catch(() => undefined); // ready before the click
      return withoutPermission();
    }
    // Also picks up a new version of the worker.
    void registerWorker().catch(() => undefined);
    const preference = readPreference();
    const subscription = await currentSubscription();
    let loss = "the subscription was gone and was made again";
    if (subscription && usesKey(subscription, publicKey)) {
      const isNew = await subscribePush(subscription);
      if (!isNew || preference !== "on") {
        savePreference("on");
        return "on";
      }
      // The server removes a device only when Google rejects it. Android still shows such a subscription as working.
      loss = "the push service had rejected the subscription, so it was made again";
      await subscription.unsubscribe();
      await unsubscribePush(subscription.endpoint);
    }
    if (preference === "off") return "off";
    // Still allowed, so no click is needed to subscribe again.
    try {
      await subscribePush(await subscribeLasting(publicKey));
    } catch (error) {
      if (!(error instanceof PushActivationError)) throw error;
      report(error.step, describe(error.reason));
      return "off";
    }
    if (preference === "on") report("lost", loss);
    savePreference("on");
    return "on";
  });
}

const withoutPermission = (): PushState =>
  readPreference() === "revoked" ? "revoked" : Notification.permission === "denied" ? "denied" : "off";

/** Must run from a click: browsers only show the permission prompt for a user gesture. */
export async function enablePush(): Promise<PushState> {
  const permission = await Notification.requestPermission();
  if (permission === "denied") return "denied";
  if (permission !== "granted") return withoutPermission();
  return exclusive(async () => {
    try {
      const { publicKey } = await getPushConfig().catch(failedAt("server"));
      if (!publicKey) return "unavailable";
      const subscription = await subscribeLasting(publicKey);
      await subscribePush(subscription).catch(failedAt("server"));
      savePreference("on");
      return "on";
    } catch (error) {
      if (error instanceof PushActivationError && error.step !== "server") report(error.step, describe(error.reason));
      throw error;
    }
  });
}

const failedAt = (step: PushStep) => (reason: unknown): never => {
  throw new PushActivationError(step, reason);
};

const describe = (reason: unknown) => (reason instanceof Error ? `${reason.name}: ${reason.message}` : String(reason)).slice(0, 300);

/**
 * Chrome cancels a new subscription at once when a page that was left a moment earlier was still asking for one.
 * Nothing reports that, so the subscription only counts once it is still there shortly after.
 */
async function subscribeLasting(publicKey: string): Promise<PushSubscription> {
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    await subscribeWithRetry(publicKey);
    await wait(1_500);
    const kept = await currentSubscription();
    if (kept && usesKey(kept, publicKey)) return kept;
  }
  throw new PushActivationError("subscribe", new DOMException("the browser dropped the subscription", "AbortError"));
}

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Android's push service often refuses the first request ("push service error"); a second try often works. */
async function subscribeWithRetry(publicKey: string): Promise<PushSubscription> {
  try {
    return await subscribe(publicKey);
  } catch (error) {
    // It already waited long enough; asking again would only double the wait.
    if (error instanceof PushActivationError && error.reason instanceof DOMException && error.reason.name === "TimeoutError") throw error;
    // The worker stays registered: removing it would also cancel the subscription made right after.
    await wait(2_000);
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

/** `byChoice`: turned off with the button, so it stays off. After a sign-out the next sign-in turns it on again. */
export async function disablePush(byChoice: boolean): Promise<void> {
  if (!isSupported()) return;
  await exclusive(async () => {
    savePreference(byChoice ? "off" : null);
    const subscription = await currentSubscription();
    if (!subscription) return;
    const { endpoint } = subscription;
    // Local first: once the browser drops the endpoint, the server's next push gets 410 and cleans up by itself.
    await subscription.unsubscribe();
    await unsubscribePush(endpoint);
  });
}

/** Sends a sample alert and checks that the phone got it: Google also accepts alerts that the phone then discards. */
export async function testPush(): Promise<PushTestResult> {
  let state = await syncPush();
  if (state !== "on") return { state, confirmed: false };
  let confirmed = await sendTest(15_000);
  if (!confirmed) {
    // The subscription looks fine but does not deliver: only a new one helps.
    report("test", "the alert did not arrive, subscribing again");
    state = await renewPush();
    if (state !== "on") return { state, confirmed: false };
    confirmed = await sendTest(30_000);
    if (!confirmed) report("test", "the alert did not arrive with a new subscription either");
  }
  // Without the permission Android discards the alert and withdraws the subscription a moment later.
  await wait(1_500);
  return { state: await syncPush(), confirmed };
}

/** Resolves to whether this device answered within `ms`. */
async function sendTest(ms: number): Promise<boolean> {
  const subscription = await currentSubscription();
  if (!subscription) return false;
  const received = pushReceived("test", ms);
  try {
    await sendTestPush(subscription.endpoint);
  } catch (error) {
    if (isNotFoundError(error)) return false; // Google no longer knows this subscription.
    throw error;
  }
  return received;
}

async function renewPush(): Promise<PushState> {
  await exclusive(async () => {
    const subscription = await currentSubscription();
    if (!subscription) return;
    await subscription.unsubscribe();
    await unsubscribePush(subscription.endpoint);
  });
  return syncPush();
}

/** Resolves once the worker says it showed the alert with this tag, or with false after `ms`. */
function pushReceived(tag: string, ms: number): Promise<boolean> {
  return new Promise((resolve) => {
    const finish = (received: boolean) => {
      clearTimeout(timer);
      navigator.serviceWorker.removeEventListener("message", onMessage);
      resolve(received);
    };
    const onMessage = (event: MessageEvent) => {
      const data = event.data as { type?: string; tag?: string } | null;
      if (data?.type === "push-shown" && data.tag === tag) finish(true);
    };
    const timer = setTimeout(() => finish(false), ms);
    navigator.serviceWorker.addEventListener("message", onMessage);
  });
}
