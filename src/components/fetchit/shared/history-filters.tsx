"use client";
import { useId, useState } from "react";
import { SlidersHorizontal } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
export type HistoryFilter = { query: string; status: string; date: string };
export const emptyHistoryFilter: HistoryFilter = { query: "", status: "", date: "" };
export function HistoryFilters({ value, onChange, bookingType = "DELIVERY" }: { value: HistoryFilter; onChange: (value: HistoryFilter) => void; bookingType?: "DELIVERY" | "RIDE" }) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState({ status: value.status, date: value.date });
  const id = useId();
  const activeCount = [value.status, value.date].filter(Boolean).length;
  const completedLabel = bookingType === "RIDE" ? "Arrived" : "Delivered";
  const statusLabel = value.status === "CANCELLED" ? "Cancelled" : value.status === "DELIVERED" ? completedLabel : "";
  const dateLabel = value.date && new Intl.DateTimeFormat("en-PH", { month: "short", day: "numeric", year: "numeric", timeZone: "Asia/Manila" }).format(new Date(`${value.date}T00:00:00+08:00`));
  function toggleFilters() {
    if (!open) setDraft({ status: value.status, date: value.date });
    setOpen(!open);
  }
  return <div className="min-w-0 space-y-3 rounded-xl border bg-card p-4">
    <div className="flex min-w-0 items-end gap-2">
      <div className="min-w-0 flex-1 space-y-1"><Label htmlFor={`${id}-search`}>Search bookings</Label><Input id={`${id}-search`} placeholder="Reference or address" value={value.query} onChange={(e) => onChange({ ...value, query: e.target.value })} /></div>
      <Button type="button" variant={open || activeCount ? "secondary" : "outline"} className="h-12 min-w-12 shrink-0 gap-1.5" aria-label={`Booking filters${activeCount ? `, ${activeCount} active` : ""}`} aria-expanded={open} aria-controls={`${id}-filters`} onClick={toggleFilters}><SlidersHorizontal className="h-4 w-4" /><span className="hidden sm:inline">Filters</span>{activeCount > 0 && <span className="rounded-full bg-primary px-1.5 text-xs text-primary-foreground">{activeCount}</span>}</Button>
    </div>
    {activeCount > 0 && <p role="status" className="w-fit rounded-full bg-primary/10 px-3 py-1 text-sm font-medium text-primary">{[statusLabel, dateLabel].filter(Boolean).join(" · ")}</p>}
    <div id={`${id}-filters`} hidden={!open}>
      <form className="grid min-w-0 gap-3 border-t pt-3 sm:grid-cols-2 [&>*]:min-w-0" onSubmit={event => { event.preventDefault(); onChange({ ...value, ...draft }); setOpen(false); }}>
        <div className="space-y-1"><Label htmlFor={`${id}-status`}>Status</Label><select id={`${id}-status`} className="h-12 w-full rounded-lg border border-input bg-background px-3 text-base focus-visible:outline-2 focus-visible:outline-ring" value={draft.status} onChange={event => setDraft({ ...draft, status: event.target.value })}><option value="">All history</option><option value="DELIVERED">{completedLabel}</option><option value="CANCELLED">Cancelled</option></select></div>
        <div className="space-y-1"><Label htmlFor={`${id}-date`}>Date</Label><Input id={`${id}-date`} type="date" className="h-12 min-w-0" value={draft.date} onChange={event => setDraft({ ...draft, date: event.target.value })} /></div>
        <div className="flex flex-wrap justify-end gap-2 sm:col-span-2">
          {(activeCount > 0 || draft.status || draft.date) && <Button type="button" variant="ghost" className="min-h-12" onClick={() => { onChange({ ...value, status: "", date: "" }); setOpen(false); }}>Clear filters</Button>}
          <Button type="submit" className="min-h-12">Apply filters</Button>
        </div>
      </form>
    </div>
  </div>;
}
