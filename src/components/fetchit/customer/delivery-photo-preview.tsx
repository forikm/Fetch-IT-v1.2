"use client";

import { useCustomerOverlayHistory } from "@/hooks/use-customer-overlay-history";
import { useEffect, useRef, useState } from "react";
import { Camera, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { SlowRequestFeedback } from "../shared/slow-request-feedback";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogTrigger } from "@/components/ui/dialog";

function ProofImage({ src }: { src: string }) {
  const [status, setStatus] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [attempt, setAttempt] = useState(0);
  const image = useRef<HTMLImageElement>(null);
  useEffect(() => {
    let closed = false;
    // A cached image can finish before React attaches its load handler.
    const node = image.current;
    if (node?.complete) queueMicrotask(() => { if (!closed) setStatus(node.naturalWidth > 0 ? 'ready' : 'failed'); });
    return () => { closed = true; };
  }, [attempt]);
  if (status === 'failed') return <div role="alert" className="space-y-3 rounded-lg border bg-muted/30 p-4 text-sm">
    <p>Couldn’t load the photo. Check your connection.</p>
    <Button type="button" className="min-h-12" variant="outline" onClick={() => { setStatus('loading'); setAttempt(value => value + 1); }}>Retry photo</Button>
  </div>;
  return <div className="space-y-2">
    <div className="relative min-h-48 rounded-lg bg-muted/30" aria-busy={status === "loading"}>
      {status === "loading" && <div role="status" className="absolute inset-0 flex items-center justify-center gap-2 p-4 text-sm text-muted-foreground"><Loader2 className="size-5 animate-spin motion-reduce:animate-none" aria-hidden="true" />Loading delivery photo…</div>}
      <img ref={image} key={attempt} src={src} alt="Drop-off verification photo" onLoad={() => setStatus("ready")} onError={() => setStatus("failed")} className={`max-h-[65dvh] min-h-48 w-full object-contain ${status === "loading" ? "opacity-0" : ""}`} />
    </div>
    {status === "loading" && <SlowRequestFeedback key={attempt} message="Still loading the photo…" />}
  </div>;
}

export function DeliveryPhotoPreview({ src, bookingRef }: { src: string; bookingRef: string }) {
  const [open, setOpen] = useState(false);
  useCustomerOverlayHistory(open, () => setOpen(false));
  return <Dialog open={open} onOpenChange={setOpen}>
    <DialogTrigger asChild>
      <Button type="button" variant="outline"><Camera aria-hidden="true" /> View delivery photo</Button>
    </DialogTrigger>
    <DialogContent className="sm:max-w-3xl">
      <DialogHeader className="text-left"><DialogTitle>Delivery photo</DialogTitle><DialogDescription>{bookingRef}</DialogDescription></DialogHeader>
      {open && <ProofImage key={src} src={src} />}
    </DialogContent>
  </Dialog>;
}
