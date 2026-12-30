import { apiClient } from "@/lib/api/client";
import type { ApiSuccess } from "@/types/api.types";

export interface AdminPushConfig {
  enabled: boolean;
  publicKey: string | null;
}

export async function getPushConfig(): Promise<AdminPushConfig> {
  const response = await apiClient.get<ApiSuccess<AdminPushConfig>>("/admin/push/config");
  return response.data.data;
}

export async function subscribePush(subscription: PushSubscription): Promise<void> {
  const { endpoint, keys } = subscription.toJSON();
  await apiClient.post("/admin/push/subscribe", { endpoint, p256dh: keys?.p256dh, auth: keys?.auth });
}

export async function unsubscribePush(endpoint: string): Promise<void> {
  await apiClient.post("/admin/push/unsubscribe", { endpoint });
}

/** Leaves a trace on the server of an error that only happens inside the phone's browser. */
export async function reportPushProblem(step: string, error: string): Promise<void> {
  await apiClient.post("/admin/push/problem", { step, error });
}

export async function sendTestPush(endpoint: string): Promise<void> {
  await apiClient.post("/admin/push/test", { endpoint });
}
