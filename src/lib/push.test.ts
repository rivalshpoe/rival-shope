import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppError } from "@/lib/api/errors";

const api = vi.hoisted(() => ({
  getPushConfig: vi.fn(),
  subscribePush: vi.fn(),
  unsubscribePush: vi.fn(),
  reportPushProblem: vi.fn(),
  sendTestPush: vi.fn(),
}));
vi.mock("@/lib/api/endpoints/adminPush", () => api);
vi.mock("@/lib/mock/adapter", () => ({ isMockApi: false }));

import * as push from "./push";

/** Skips the waiting times. */
async function now<T>(work: Promise<T>): Promise<T> {
  await vi.runAllTimersAsync();
  return work;
}
const enablePush = () => now(push.enablePush());
const syncPush = () => now(push.syncPush());
const testPush = () => now(push.testPush());
const disablePush = (byChoice: boolean) => now(push.disablePush(byChoice));

const PUBLIC_KEY = "AQID";
let permission: NotificationPermission;
let subscription: { endpoint: string; options: object; unsubscribe: () => Promise<boolean> } | null;
let created: number;
let dropsNext: number;
let listeners: Set<(event: MessageEvent) => void>;

/** What a phone does: it keeps the subscription only while the permission is granted. */
function phoneSets(next: NotificationPermission) {
  permission = next;
  if (next !== "granted") subscription = null;
}

beforeEach(() => {
  permission = "granted";
  subscription = null;
  created = 0;
  dropsNext = 0;
  vi.useFakeTimers();
  listeners = new Set();
  window.localStorage.clear();
  vi.clearAllMocks();
  api.getPushConfig.mockResolvedValue({ enabled: true, publicKey: PUBLIC_KEY });
  api.subscribePush.mockResolvedValue(false);
  for (const call of [api.unsubscribePush, api.reportPushProblem]) call.mockResolvedValue(undefined);
  api.sendTestPush.mockImplementation(async () => {
    for (const listener of listeners) listener({ data: { type: "push-shown", tag: "test" } } as MessageEvent);
  });

  const registration = {
    active: {},
    pushManager: {
      getSubscription: async () => subscription,
      subscribe: async () => {
        if (permission !== "granted") throw new DOMException("denied", "NotAllowedError");
        created += 1;
        subscription = {
          endpoint: `https://fcm.googleapis.com/${created}`,
          options: { applicationServerKey: new Uint8Array([1, 2, 3]).buffer },
          unsubscribe: async () => {
            subscription = null;
            return true;
          },
        };
        const made = subscription;
        if (dropsNext > 0) {
          dropsNext -= 1;
          setTimeout(() => (subscription = null), 40);
        }
        return made;
      },
    },
  };
  vi.stubGlobal("PushManager", class {});
  vi.stubGlobal("Notification", {
    get permission() {
      return permission;
    },
    requestPermission: async () => {
      if (permission === "default") permission = "granted";
      return permission;
    },
  });
  vi.stubGlobal("matchMedia", () => ({ matches: true }));
  Object.defineProperty(navigator, "serviceWorker", {
    configurable: true,
    value: {
      register: async () => registration,
      getRegistration: async () => registration,
      addEventListener: (_: string, listener: (event: MessageEvent) => void) => listeners.add(listener),
      removeEventListener: (_: string, listener: (event: MessageEvent) => void) => listeners.delete(listener),
    },
  });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("phone notifications", () => {
  it("subscribes again by itself when the phone dropped the subscription", async () => {
    expect(await enablePush()).toBe("on");
    phoneSets("default");
    phoneSets("granted");

    expect(await syncPush()).toBe("on");
    expect(created).toBe(2);
    expect(api.subscribePush).toHaveBeenLastCalledWith(expect.objectContaining({ endpoint: "https://fcm.googleapis.com/2" }));
    expect(api.reportPushProblem).toHaveBeenCalledWith("lost", expect.stringContaining("opened as: app"));
  });

  it("tells the owner when the phone withdrew the permission, and recovers once it is back", async () => {
    await enablePush();
    phoneSets("default");

    expect(await syncPush()).toBe("revoked");
    expect(await syncPush()).toBe("revoked");
    expect(api.reportPushProblem).toHaveBeenCalledTimes(1);
    phoneSets("granted");
    expect(await syncPush()).toBe("on");
  });

  it("stays off after the button, but comes back after a sign-out", async () => {
    await enablePush();
    await disablePush(true);
    expect(await syncPush()).toBe("off");
    expect(created).toBe(1);

    await enablePush();
    await disablePush(false);
    expect(api.unsubscribePush).toHaveBeenLastCalledWith("https://fcm.googleapis.com/2");
    expect(await syncPush()).toBe("on");
  });

  it("makes the subscription again when the browser cancels it right away", async () => {
    dropsNext = 1;
    expect(await enablePush()).toBe("on");
    expect(api.subscribePush).toHaveBeenCalledTimes(1);
    expect(api.subscribePush).toHaveBeenCalledWith(expect.objectContaining({ endpoint: "https://fcm.googleapis.com/2" }));
  });

  it("renews a subscription that the server had removed as rejected", async () => {
    await enablePush();
    api.subscribePush.mockResolvedValueOnce(true);
    expect(await syncPush()).toBe("on");
    expect(created).toBe(2);
    expect(api.unsubscribePush).toHaveBeenCalledWith("https://fcm.googleapis.com/1");
    expect(api.subscribePush).toHaveBeenLastCalledWith(expect.objectContaining({ endpoint: "https://fcm.googleapis.com/2" }));
  });

  it("does not touch a device that never allowed notifications", async () => {
    permission = "default";
    expect(await syncPush()).toBe("off");
    permission = "denied";
    expect(await syncPush()).toBe("denied");
    expect(created).toBe(0);
    expect(api.reportPushProblem).not.toHaveBeenCalled();
  });

  it("confirms a test alert only when the phone answers", async () => {
    await enablePush();
    expect(await testPush()).toEqual({ state: "on", confirmed: true });
    expect(listeners.size).toBe(0);
  });

  it("notices that the phone discarded the test alert", async () => {
    await enablePush();
    api.sendTestPush.mockImplementation(async () => {
      for (const listener of listeners) listener({ data: { type: "push-shown", tag: "test" } } as MessageEvent);
      phoneSets("default");
    });
    expect((await testPush()).state).toBe("revoked");
  });

  it("subscribes again and repeats the test when the alert never arrives", async () => {
    await enablePush();
    api.sendTestPush.mockResolvedValueOnce(undefined); // accepted, but the phone stays silent
    expect(await testPush()).toEqual({ state: "on", confirmed: true });
    expect(api.unsubscribePush).toHaveBeenCalledWith("https://fcm.googleapis.com/1");
    expect(api.sendTestPush).toHaveBeenLastCalledWith("https://fcm.googleapis.com/2");
  });

  it("says so when no alert arrives at all", async () => {
    await enablePush();
    api.sendTestPush.mockResolvedValue(undefined);
    expect(await testPush()).toEqual({ state: "on", confirmed: false });
    expect(api.sendTestPush).toHaveBeenCalledTimes(2);
  });

  it("makes a new subscription when Google rejects the old one", async () => {
    await enablePush();
    api.sendTestPush.mockRejectedValueOnce(new AppError("NOT_FOUND", "", null, 404));
    expect(await testPush()).toEqual({ state: "on", confirmed: true });
    expect(api.sendTestPush).toHaveBeenLastCalledWith("https://fcm.googleapis.com/2");
  });
});
