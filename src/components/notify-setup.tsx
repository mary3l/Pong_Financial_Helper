"use client";

import { useEffect, useState, useTransition } from "react";
import {
  removePushEndpoint,
  removePushSubscription,
  saveNotifyPrefs,
  savePushSubscription,
  sendTestPush,
  type NotifyPrefs,
  type NotifyResult,
} from "@/app/notify-actions";
import { useIos, useStandalone } from "@/app/welcome/install-button";
import type { PushPhone } from "@/lib/data";

const PREFS: { key: keyof NotifyPrefs; label: string }[] = [
  { key: "bills", label: "Bills & payments" },
  { key: "payday", label: "Payday" },
  { key: "people", label: "Utang / pautang" },
];

/** "iPhone", "Android", "Chrome"…: just enough to tell your phones apart. */
export function deviceLabel(ua: string): string {
  if (/iPhone/.test(ua)) return "iPhone";
  if (/iPad/.test(ua)) return "iPad";
  if (/Android/.test(ua)) return "Android";
  if (/Edg\//.test(ua)) return "Edge";
  if (/Firefox\//.test(ua)) return "Firefox";
  if (/Chrome\//.test(ua)) return "Chrome";
  if (/Safari\//.test(ua)) return "Safari";
  return "Browser";
}

/** The VAPID public key as the bytes pushManager.subscribe wants. */
function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const base64 = base64url.replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(base64 + "=".repeat((4 - (base64.length % 4)) % 4));
  const bytes = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

async function workerRegistration(): Promise<ServiceWorkerRegistration> {
  const existing = await navigator.serviceWorker.getRegistration("/");
  if (!existing)
    await navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" });
  return navigator.serviceWorker.ready;
}

/** Settings › Notifications: turn on for this phone, pick kinds, your phones. */
export function NotifySetup({
  phones,
  prefs: savedPrefs,
  publicKey,
}: {
  phones: PushPhone[];
  prefs: NotifyPrefs;
  publicKey: string | null;
}) {
  const ios = useIos();
  const standalone = useStandalone();
  const [supported, setSupported] = useState<boolean | null>(null);
  const [endpoint, setEndpoint] = useState<string | null>(null);
  const [prefs, setPrefs] = useState(savedPrefs);
  const [message, setMessage] = useState<{ error?: string; status?: string }>({});
  const [busy, startBusy] = useTransition();

  useEffect(() => {
    const ok = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
    let live = true;
    (async () => {
      const reg = ok ? await navigator.serviceWorker.getRegistration("/") : undefined;
      const sub = reg ? await reg.pushManager.getSubscription() : null;
      if (!live) return;
      setSupported(ok);
      setEndpoint(sub?.endpoint ?? null);
    })().catch(() => live && setSupported(ok));
    return () => {
      live = false;
    };
  }, []);

  const thisPhoneOn = endpoint !== null && phones.some((p) => p.endpoint === endpoint);

  function show(result: NotifyResult, status?: string) {
    setMessage(result.error ? { error: result.error } : { status });
  }

  function turnOn() {
    startBusy(async () => {
      if (!publicKey) return show({ error: "Notifications aren't set up on the server yet." });
      try {
        const permission = await Notification.requestPermission();
        if (permission !== "granted") {
          return show({ error: "Notifications are blocked. Allow them in your phone's settings." });
        }
        const reg = await workerRegistration();
        const sub =
          (await reg.pushManager.getSubscription()) ??
          (await reg.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: keyBytes(publicKey),
          }));
        const json = sub.toJSON();
        const result = await savePushSubscription({
          endpoint: sub.endpoint,
          p256dh: json.keys?.p256dh ?? "",
          auth: json.keys?.auth ?? "",
          label: deviceLabel(navigator.userAgent),
        });
        if (!result.error) setEndpoint(sub.endpoint);
        show(result, "On");
      } catch {
        show({ error: "This browser can't get notifications." });
      }
    });
  }

  function turnOff() {
    startBusy(async () => {
      try {
        const reg = await navigator.serviceWorker.getRegistration("/");
        const sub = await reg?.pushManager.getSubscription();
        await sub?.unsubscribe();
      } catch {
        // Removed from Pong below all the same.
      }
      const result = endpoint ? await removePushEndpoint(endpoint) : {};
      if (!result.error) setEndpoint(null);
      show(result, "Off");
    });
  }

  function toggle(key: keyof NotifyPrefs, on: boolean) {
    const next = { ...prefs, [key]: on };
    setPrefs(next);
    startBusy(async () => {
      const result = await saveNotifyPrefs(next);
      if (result.error) setPrefs(prefs);
      show(result, "Saved");
    });
  }

  function remove(id: string) {
    startBusy(async () => show(await removePushSubscription(id), "Removed"));
  }

  function test() {
    startBusy(async () => {
      const result = await sendTestPush();
      show(result, result.sent ? `Sent to ${result.sent}` : undefined);
    });
  }

  const button = "h-12 rounded-[18px] px-5 font-extrabold text-ink disabled:opacity-60";
  const outline = `${button} border-2 border-line font-bold hover:bg-mint`;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span className="font-bold">This phone</span>
        {supported === null ? (
          <span className="h-12 w-28 rounded-[18px] bg-line-soft" />
        ) : ios && !standalone ? (
          <span className="text-sm text-muted">
            Share → <strong className="text-ink">Add to Home Screen</strong>, then open Pong there
          </span>
        ) : !supported ? (
          <span className="text-sm text-muted">Not supported here</span>
        ) : thisPhoneOn ? (
          <button type="button" onClick={turnOff} disabled={busy} className={outline}>
            Turn off
          </button>
        ) : (
          <button type="button" onClick={turnOn} disabled={busy} className={`${button} bg-sun`}>
            Turn on
          </button>
        )}
      </div>

      <fieldset className="flex flex-col gap-1" disabled={busy}>
        <legend className="sr-only">Notify me about</legend>
        {PREFS.map(({ key, label }) => (
          <label key={key} className="flex min-h-11 items-center justify-between gap-3">
            <span className="text-[15px]">{label}</span>
            <input
              type="checkbox"
              checked={prefs[key]}
              onChange={(e) => toggle(key, e.target.checked)}
              className="h-5 w-5 shrink-0 accent-sea"
            />
          </label>
        ))}
      </fieldset>

      {phones.length > 0 && (
        <section className="flex flex-col gap-1">
          <h3 className="text-[13px] font-extrabold text-muted">PHONES</h3>
          <ul className="flex flex-col">
            {phones.map((p) => (
              <li key={p.id} className="flex min-h-11 items-center justify-between gap-3">
                <span className="text-[15px]">
                  {p.label ?? "Phone"}
                  {p.endpoint === endpoint && <span className="text-muted"> · this one</span>}
                </span>
                <button
                  type="button"
                  onClick={() => remove(p.id)}
                  disabled={busy}
                  className="font-bold text-coral-text underline disabled:opacity-60"
                >
                  Remove
                </button>
              </li>
            ))}
          </ul>
          <button type="button" onClick={test} disabled={busy} className={`${outline} w-fit`}>
            Send a test
          </button>
        </section>
      )}

      <p
        role={message.error ? "alert" : "status"}
        className={`text-sm empty:hidden ${message.error ? "font-bold text-coral-text" : "text-muted"}`}
      >
        {message.error ?? message.status}
      </p>
    </div>
  );
}
