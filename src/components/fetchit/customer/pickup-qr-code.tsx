"use client";

import { useRef } from "react";
import { QRCodeCanvas } from "qrcode.react";
import { Button } from "@/components/ui/button";
import { encodePickupQr } from "@/lib/pickup-qr";

export default function PickupQrCode({ bookingId, otp, expiresAt }: { bookingId: string; otp: string; expiresAt: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);

  function saveImage() {
    if (!canvas.current || Date.parse(expiresAt) <= Date.now()) return;
    const link = document.createElement("a");
    link.href = canvas.current.toDataURL("image/png");
    link.download = "fetchit-pickup-qr.png";
    link.click();
  }

  return (
    <div className="space-y-2 text-center">
      <div className="mx-auto w-fit max-w-full rounded-xl bg-white p-2">
        <QRCodeCanvas ref={canvas} value={encodePickupQr(bookingId, otp, expiresAt)} size={224} level="M" marginSize={4}
          bgColor="#ffffff" fgColor="#000000" role="img" aria-label="Your ride pickup QR code"
          className="h-auto max-w-full" />
      </div>
      <p className="text-sm text-muted-foreground">Let your driver scan this QR, or tell them the code below.</p>
      <Button type="button" className="min-h-12" variant="ghost" onClick={saveImage}>Save pickup QR image</Button>
    </div>
  );
}
