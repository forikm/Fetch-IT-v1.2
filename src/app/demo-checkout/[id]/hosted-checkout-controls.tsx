"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { clearPaidCheckout } from "./checkout-controls";

export function HostedCheckoutControls({ checkoutId, customerId, draftId, bookingType, canStart, canCheck, paid, returned }: {
  checkoutId: string; customerId: string; draftId: string; bookingType: string;
  canStart: boolean; canCheck: boolean; paid: boolean; returned: boolean;
}) {
  const router = useRouter();
  const running = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [waiting, setWaiting] = useState(false);
  const submit = useCallback(async (action: "start" | "check") => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError("");
    setWaiting(false);
    try {
      const response = await fetch(`/api/checkouts/${encodeURIComponent(checkoutId)}/xendit`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not check the Xendit test payment.");
      if (action === "start" && data.checkoutUrl) {
        window.location.assign(data.checkoutUrl);
        return;
      }
      if (data.status === "PENDING") {
        if (action === "start") router.refresh();
        setWaiting(true);
      }
      else router.refresh();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not check the Xendit test payment.");
    } finally {
      running.current = false;
      setBusy(false);
    }
  }, [checkoutId, router]);

  useEffect(() => {
    if (paid) {
      void clearPaidCheckout(customerId, bookingType, draftId);
      return;
    }
    if (returned && canCheck) {
      const timer = window.setTimeout(() => void submit("check"), 0);
      return () => window.clearTimeout(timer);
    }
  }, [bookingType, canCheck, customerId, draftId, paid, returned, submit]);

  useEffect(() => {
    if (paid) return;
    function refreshRestoredPage(event: PageTransitionEvent) {
      if (event.persisted) router.refresh();
    }
    window.addEventListener("pageshow", refreshRestoredPage);
    return () => window.removeEventListener("pageshow", refreshRestoredPage);
  }, [paid, router]);

  if (!canStart && !canCheck) return null;
  return <div className="space-y-3" aria-busy={busy}>
    {canStart && <Button className="w-full h-12 rounded-xl" disabled={busy} onClick={() => void submit("start")}>
      {busy ? "Contacting Xendit…" : "Continue to Xendit test checkout"}
    </Button>}
    {canCheck && <Button className="w-full" variant={canStart ? "outline" : "default"} disabled={busy} onClick={() => void submit("check")}>
      Check test payment status
    </Button>}
    {waiting && <p role="status" className="text-sm text-muted-foreground">Waiting for Xendit to confirm the test payment. You can check again.</p>}
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
  </div>;
}
