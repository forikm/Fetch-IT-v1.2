"use client";

import { Button } from '@/components/ui/button';
import { useBookingRouteChange } from '@/hooks/use-booking-route-change';
import { formatRouteFare } from '@/lib/route-change-types';
import { planningTravelSeconds, travelTimeRange } from '@/lib/eta-policy';

export function RouteChangeRequest({ change, disabled, vehicleClass }: {
  change: ReturnType<typeof useBookingRouteChange>; disabled: boolean; vehicleClass: string;
}) {
  const request = change.latest;
  if (request?.status !== 'PENDING') {
    if (request?.status === 'DECLINED') return <p role="status" className="rounded-xl border bg-card px-4 py-3 text-sm">Current route kept.</p>;
    if (request?.status === 'EXPIRED') return <p role="status" className="rounded-xl border bg-card px-4 py-3 text-sm">Route request expired. Current route kept.</p>;
    if (!change.approved) return null;
    return <p role="status" className="rounded-xl border bg-card px-4 py-3 text-sm">
      <strong>Route updated.</strong> Fare {formatRouteFare(change.approved.fareCents)}.
    </p>;
  }
  const fareChanged = request.previousFareCents !== request.fareCents;
  const range = travelTimeRange(planningTravelSeconds(request.route.distanceMeters, request.route.durationSeconds, vehicleClass));
  function decide(decision: 'APPROVED' | 'DECLINED') {
    if (disabled || !request) return;
    void change.submit('PATCH', { id: request.id, decision });
  }
  return <section aria-label="Proposed route change" className="space-y-3 rounded-xl border border-amber-400/60 bg-card p-4">
    <h3 className="text-base font-semibold">Switch to the proposed route?</h3>
    <p className="text-sm text-muted-foreground">Dashed route · {(request.remainingMeters / 1000).toFixed(2)} km remaining · About {range} min</p>
    <dl className="space-y-1.5 text-sm">
      {fareChanged && <div className="flex justify-between gap-3"><dt>Current fare</dt><dd>{formatRouteFare(request.previousFareCents)}</dd></div>}
      <div className="flex justify-between gap-3 font-semibold"><dt>{fareChanged ? 'New fare if approved' : 'Fare stays the same'}</dt><dd>{formatRouteFare(request.fareCents)}</dd></div>
    </dl>
    <div className="flex flex-wrap gap-2">
      <Button type="button" variant="outline" className="min-h-12 flex-1" disabled={change.busy || disabled} onClick={() => decide('DECLINED')}>Keep current route</Button>
      <Button type="button" className="min-h-12 flex-1" disabled={change.busy || disabled} onClick={() => decide('APPROVED')}>{change.busy ? 'Saving…' : 'Approve switch'}</Button>
    </div>
    {disabled && <p className="text-sm text-muted-foreground">Reconnect to respond.</p>}
    {change.error && <p role="alert" className="text-sm text-destructive">{change.error}</p>}
  </section>;
}
