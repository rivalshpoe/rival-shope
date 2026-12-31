"use client";

import { queryOptions, useQuery, useQueryClient } from "@tanstack/react-query";
import { BellOff, BellRing, Smartphone } from "lucide-react";
import { useEffect, useState } from "react";
import { disablePush, enablePush, PushActivationError, syncPush, testPush, type PushState } from "@/lib/push";
import { useToast } from "./AdminFeedback";
import { panelClass, PendingButton, secondaryButtonClass } from "./AdminUI";
import { cx, friendlyError } from "./admin-utils";

/** Checked again when the dashboard comes back to the front: an installed app is resumed without a reload. */
const pushStateQuery = queryOptions({
  queryKey: ["admin", "push-state"],
  queryFn: syncPush,
  staleTime: 60_000,
  refetchInterval: 5 * 60_000,
  retry: 1,
  refetchOnWindowFocus: true,
});

const TEXT: Record<Exclude<PushState, "unavailable">, { title: string; description: string }> = {
  off: { title: "إشعارات الجوال", description: "تنبيه فوري على هذا الجهاز عند وصول طلب جديد أو انخفاض المخزون، حتى واللوحة مغلقة." },
  on: { title: "الإشعارات مفعّلة على هذا الجهاز", description: "تسجيل الخروج من اللوحة يوقفها على هذا الجهاز." },
  revoked: {
    title: "توقفت الإشعارات على هذا الجهاز",
    description:
      "سحب الجوال إذن الإشعارات، فلن يصلك تنبيه بالطلبات الجديدة. اضغط «تفعيل الإشعارات». وإن تكرر ذلك: إعدادات الجوال ← التطبيقات ← «إدارة ريفال» ← الإشعارات ← سماح. وإن كان تطبيق المتجر «Rival» مثبتًا أيضًا فاسمح لإشعاراته بالطريقة نفسها أو احذفه، لأنه يوقف إشعارات اللوحة.",
  },
  denied: {
    title: "الإشعارات محظورة على هذا الجهاز",
    description:
      "للسماح بها من الجوال: إعدادات الجوال ← التطبيقات ← «إدارة ريفال» (أو Chrome إن كنت تفتح اللوحة منه) ← الإشعارات ← سماح. ومن المتصفح: إعدادات المواقع ← الإشعارات ← rival-shope.com ← سماح. ثم أعد فتح اللوحة.",
  },
  "ios-install": { title: "إشعارات الجوال", description: "على الآيفون: زر المشاركة ← إضافة إلى الشاشة الرئيسية، ثم افتح اللوحة من الأيقونة وفعّل الإشعارات." },
  unsupported: { title: "إشعارات الجوال", description: "هذا المتصفح لا يدعم الإشعارات. افتح اللوحة من متصفح Chrome." },
};

/** Says what to do about it. The code at the end tells support which step the phone refused. */
function activationMessage(error: unknown): string {
  if (!(error instanceof PushActivationError)) return friendlyError(error, "تعذّر تفعيل الإشعارات. حاول مجددًا.");
  const name = error.reason instanceof Error ? error.reason.name : "";
  const advice =
    error.step === "server"
      ? friendlyError(error.reason, "تعذّر حفظ التفعيل على السيرفر. حاول مجددًا.")
      : error.step === "worker"
        ? "متصفح الجوال لم يجهّز الإشعارات. حدّث تطبيق Chrome، وتأكد أنك لست في وضع التصفح المتخفي، ثم افتح اللوحة من جديد وحاول مرة أخرى."
        : name === "NotAllowedError"
          ? "الجوال يمنع إشعارات المتصفح. افتح إعدادات الجوال ← التطبيقات ← Chrome ← الإشعارات ← سماح، ثم حاول مجددًا."
          : "خدمة إشعارات Google على الجوال لم تستجب. افتح اللوحة من تطبيق Chrome نفسه (وليس من متصفح آخر)، وأوقف VPN أو مانع الإعلانات إن وُجد، وحدّث «خدمات Google Play»، ثم أعد تشغيل الجوال وحاول مجددًا.";
  return `${advice} (الرمز: ${error.code})`;
}

/** Keeps this device subscribed on every dashboard page, not only where the card is shown. */
export function PushSync() {
  const client = useQueryClient();
  useQuery(pushStateQuery);

  useEffect(() => {
    // Android applies the installed app's own permission a few seconds after the page has loaded.
    let status: PermissionStatus | undefined;
    let cancelled = false;
    const refresh = () => void client.invalidateQueries({ queryKey: pushStateQuery.queryKey });
    navigator.permissions
      ?.query({ name: "notifications" })
      .then((result) => {
        if (cancelled) return;
        status = result;
        status.addEventListener("change", refresh);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
      status?.removeEventListener("change", refresh);
    };
  }, [client]);

  return null;
}

/** Turns phone notifications on or off for this device. `promptOnly` hides the card unless there is something to enable. */
export function PushCard({ promptOnly = false }: { promptOnly?: boolean }) {
  const toast = useToast();
  const client = useQueryClient();
  const [pending, setPending] = useState<"toggle" | "test" | null>(null);
  const [reported, setReported] = useState<{ message: string; state: PushState } | null>(null);
  const { data: state } = useQuery(pushStateQuery);
  // A message about an earlier state would contradict the card.
  const problem = reported?.state === state ? reported?.message : undefined;

  // Once shown on the home page it stays until the result of the test alert is known.
  if (!state || state === "unavailable" || (promptOnly && !pending && !problem && state !== "off" && state !== "revoked")) return null;

  const setProblem = (message: string, about: PushState = state) => setReported({ message, state: about });
  const setState = (next: PushState) => client.setQueryData(pushStateQuery.queryKey, next);

  const run = async (kind: "toggle" | "test", action: () => Promise<void>, onError: (error: unknown) => void) => {
    setPending(kind);
    setReported(null);
    try {
      await action();
    } catch (error) {
      onError(error);
    } finally {
      setPending(null);
    }
  };

  const test = () =>
    run("test", async () => {
      const { state: next, confirmed } = await testPush();
      setState(next);
      if (next !== "on") toast.error("لم يعرض الجوال الإشعار. اتبع الخطوات في بطاقة الإشعارات.");
      else if (confirmed) toast.success("وصل الإشعار التجريبي إلى هذا الجهاز");
      else setProblem("أُرسل الإشعار، لكن الجوال لم يؤكد وصوله. إن لم يظهر بعد قليل: تأكد من الإنترنت، وأوقف «توفير البطارية» و«عدم الإزعاج»، ثم حاول مجددًا.", next);
    }, (error) => toast.error(friendlyError(error, "تعذّر إرسال الإشعار التجريبي. حاول مجددًا.")));

  const enable = async () => {
    let next: PushState | undefined;
    await run("toggle", async () => {
      next = await enablePush();
      setState(next);
      if (next !== "on") toast.error("لم يُسمح بالإشعارات على هذا الجهاز.");
    }, (error) => setProblem(activationMessage(error)));
    // Shows the owner right away that alerts really arrive.
    if (next === "on") await test();
  };

  const disable = () =>
    run("toggle", async () => {
      await disablePush(true);
      setState("off");
      toast.success("تم إيقاف الإشعارات على هذا الجهاز");
    }, (error) => toast.error(friendlyError(error, "تعذّر إيقاف الإشعارات.")));

  const { title, description } = TEXT[state];
  return (
    <section className={cx(panelClass, "mb-5 flex flex-wrap items-center gap-4 p-5")} aria-label="إشعارات الجوال">
      <span className={cx("flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl", state === "on" ? "bg-emerald-50 text-emerald-700" : "bg-[#f3ebdf] text-[#8a5f33]")}>
        {state === "on" ? <BellRing className="h-5 w-5" /> : state === "denied" || state === "revoked" ? <BellOff className="h-5 w-5" /> : <Smartphone className="h-5 w-5" />}
      </span>
      <div className="min-w-0 flex-1 basis-56">
        <h2 className="text-sm font-bold">{title}</h2>
        <p className="mt-1 text-sm leading-6 text-[#6f665d]">{description}</p>
        {problem && <p role="alert" className="mt-2 text-sm font-bold leading-6 text-red-700">{problem}</p>}
      </div>
      {(state === "off" || state === "revoked") && <PendingButton type="button" isPending={pending === "toggle"} onClick={enable}>تفعيل الإشعارات</PendingButton>}
      {state === "on" && (
        <div className="flex flex-wrap gap-2">
          <PendingButton type="button" isPending={pending === "test"} disabled={pending !== null} onClick={test} className={secondaryButtonClass}>إشعار تجريبي</PendingButton>
          <PendingButton type="button" isPending={pending === "toggle"} disabled={pending !== null} onClick={disable} className={secondaryButtonClass}>إيقاف</PendingButton>
        </div>
      )}
    </section>
  );
}
