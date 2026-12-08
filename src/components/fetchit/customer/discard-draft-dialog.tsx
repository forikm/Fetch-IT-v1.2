"use client";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

export function DiscardDraftDialog({ open, onOpenChange, onDiscard, busy, error }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDiscard: () => void;
  busy: boolean;
  error?: string | null;
}) {
  return <Dialog open={open} onOpenChange={next => { if (!busy) onOpenChange(next); }}>
    <DialogContent showCloseButton={!busy} className="sm:max-w-sm">
      <DialogHeader>
        <DialogTitle>Discard booking draft?</DialogTitle>
        <DialogDescription>Your saved pickup, drop-off and booking details will be cleared.</DialogDescription>
      </DialogHeader>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <DialogFooter>
        <Button type="button" variant="outline" className="min-h-12" disabled={busy} onClick={() => onOpenChange(false)}>Keep draft</Button>
        <Button type="button" variant="destructive" className="min-h-12" disabled={busy} onClick={onDiscard}>{busy ? "Discarding…" : "Discard draft"}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
