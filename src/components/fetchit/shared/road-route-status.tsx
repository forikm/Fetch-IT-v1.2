"use client";

import { ChevronDown } from "lucide-react";
import { Button } from "@/components/ui/button";

export function RoadRouteStatus({ loading, error, warnings, onRetry }: {
  loading: boolean; error: string | null; warnings: string[]; onRetry: () => void;
}) {
  if (!loading && !error && !warnings.length) return null;
  if (loading) return <p role="status" className="pointer-events-none absolute left-2 top-2 z-10 rounded-md border bg-card/95 px-2.5 py-1 text-xs shadow-sm">Finding route…</p>;
  return <details className="group absolute left-2 top-2 z-10 max-w-[calc(100%-5rem)] rounded-lg border bg-card/95 text-xs shadow-sm">
    <summary className="flex min-h-12 cursor-pointer list-none items-center gap-2 px-3 font-medium [&::-webkit-details-marker]:hidden">{error ? "Route unavailable" : "Route notices"}<ChevronDown aria-hidden="true" className="size-3.5 shrink-0 group-open:rotate-180" /></summary>
    <div className="max-h-36 space-y-2 overflow-y-auto px-3 pb-3">
      {error && <div role="alert" className="space-y-2"><p>{error}</p><Button type="button" size="sm" variant="outline" onClick={onRetry}>Retry road route</Button></div>}
      {warnings.length > 0 && <ul className="list-disc space-y-1 pl-4">{warnings.map(warning => <li key={warning}>{warning}</li>)}</ul>}
    </div>
  </details>;
}
