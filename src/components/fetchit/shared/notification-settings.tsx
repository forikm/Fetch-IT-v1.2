"use client";
import { useState } from "react";
import { useCustomerData } from "@/hooks/use-customer-data";
import { useAppStore } from "@/lib/store";
import { enableCustomerPush, disableCustomerPush } from "@/lib/customer-push";

function NotificationToggle({ label, checked, disabled, onChange }: {
  label: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}) {
  return <label className="relative flex min-h-14 cursor-pointer items-center justify-between gap-3 px-4 py-2 text-sm font-medium has-[:disabled]:cursor-default sm:text-base">
    <span>{label}</span>
    <input className="peer sr-only" type="checkbox" role="switch" checked={checked} disabled={disabled} onChange={event => onChange(event.target.checked)} />
    <span
      aria-hidden="true"
      className="relative h-6 w-11 shrink-0 rounded-full border border-input bg-muted before:absolute before:left-0.5 before:top-0.5 before:size-[18px] before:rounded-full before:bg-muted-foreground before:content-[''] peer-checked:border-primary peer-checked:bg-primary peer-checked:before:translate-x-5 peer-checked:before:bg-primary-foreground peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-ring peer-disabled:opacity-60 motion-safe:before:transition-transform"
    />
  </label>;
}

export function NotificationSettings() {
  const id = useAppStore(s => s.user?.id ?? "anonymous");
  const [preferences, save] = useCustomerData(id, "notifications", { inApp: true, browser: false }, true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function updateBackgroundAlerts(enabled: boolean) {
    if (busy || enabled === preferences.browser) return;
    setBusy(true);
    setError("");
    try {
      if (enabled) await enableCustomerPush(id);
      else await disableCustomerPush();
      save(previous => ({ ...previous, browser: enabled }));
    } catch (error) {
      setError(error instanceof Error ? error.message : "Couldn’t update background alerts.");
    } finally {
      setBusy(false);
    }
  }

  return <div className="space-y-2">
    <div className="divide-y rounded-xl border bg-card">
      <NotificationToggle label="In-app updates" checked={preferences.inApp} onChange={inApp => save(previous => ({ ...previous, inApp }))} />
      <NotificationToggle label="Background alerts" checked={preferences.browser} disabled={busy || id === "anonymous"} onChange={enabled => void updateBackgroundAlerts(enabled)} />
    </div>
    {busy && <p role="status" className="text-sm text-muted-foreground">Updating alerts…</p>}
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    {!preferences.browser && <details className="text-sm text-muted-foreground">
      <summary className="min-h-12 cursor-pointer rounded-lg py-3 focus-visible:outline-2 focus-visible:outline-ring">Set up alerts</summary>
      <p>Allow notifications to get updates when Fetch-It is closed. On iPhone or iPad, open Fetch-It from your Home Screen first.</p>
    </details>}
  </div>;
}
