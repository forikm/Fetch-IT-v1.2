import { NextRequest, NextResponse } from 'next/server';
import type { Prisma } from '@prisma/client';
import { db } from '@/lib/db';
import { requireCustomer, customerErrorResponse } from '@/lib/customer-access';
import { limitRequests, RateLimitError, withRequestLog } from '@/lib/request-guard';
import { bookingTransaction } from '@/lib/booking-transaction';
import { canRepriceRoute, latestRouteChanges, lockRouteBooking, requireSameRouteOrigin, RouteChangeError, routeChangeState } from '@/lib/route-change-store';
import { routeChangeLeg } from '@/lib/route-change-types';

type Params = { params: Promise<{ id: string }> };
const headers = { 'Cache-Control': 'private, no-store' };
function failure(error: unknown) {
  if (error instanceof RateLimitError) throw error;
  if (error instanceof RouteChangeError) return NextResponse.json({ error: error.message }, { status: error.status, headers });
  return customerErrorResponse(error);
}

async function get(_request: NextRequest, { params }: Params) {
  try {
    const { uid } = await requireCustomer();
    const { id } = await params;
    const booking = await db.booking.findFirst({ where: { id, customerId: uid } });
    if (!booking) throw new RouteChangeError('Booking not found.', 404);
    return NextResponse.json(await routeChangeState(db, booking), { headers });
  } catch (error) { return failure(error); }
}

async function patch(request: NextRequest, { params }: Params) {
  try {
    const { uid } = await requireCustomer();
    requireSameRouteOrigin(request, request.nextUrl.origin);
    await limitRequests('customer:route-change', uid, 18, 60_000);
    const { id } = await params;
    const body = await request.json().catch(() => null);
    if (typeof body?.id !== 'string' || !['APPROVED', 'DECLINED'].includes(body?.decision))
      throw new RouteChangeError('Choose whether to switch routes.', 400);
    const state = await bookingTransaction(db, async tx => {
      const booking = await lockRouteBooking(tx, id, { customerId: uid });
      if (!booking || booking.customerId !== uid) throw new RouteChangeError('Booking not found.', 404);
      const leg = routeChangeLeg(booking.status);
      if (!leg) throw new RouteChangeError('This booking is no longer on the proposed leg.');
      const [proposal, approved] = await latestRouteChanges(tx, booking, leg);
      if (!proposal || proposal.id !== body.id)
        throw new RouteChangeError('This route request is no longer current.');
      if (proposal.status === body.decision) return routeChangeState(tx, booking);
      const now = new Date();
      if (proposal.status !== 'PENDING' || proposal.expiresAt <= now)
        throw new RouteChangeError('This route request expired. Ask your rider to send a new one.');
      if (body.decision === 'APPROVED') {
        if (proposal.priorRouteId !== (approved?.id ?? null) ||
            proposal.previousFareCents !== Math.round(Number(booking.totalFare) * 100) ||
            proposal.previousDistanceKm !== booking.distanceKm ||
            (proposal.fareBreakdown && !(await canRepriceRoute(tx, booking, leg))))
          throw new RouteChangeError('The booking or payment changed. Ask your rider to send a new route request.');
        if (proposal.fareBreakdown) await tx.booking.update({ where: { id }, data: {
          totalFare: proposal.fareCents / 100, distanceKm: proposal.distanceKm,
          fareBreakdown: proposal.fareBreakdown as Prisma.InputJsonValue,
        } });
      }
      await tx.bookingRouteChange.update({ where: { id: proposal.id }, data: { status: body.decision, decidedAt: now } });
      return routeChangeState(tx, booking);
    });
    return NextResponse.json(state, { headers });
  } catch (error) { return failure(error); }
}

export const GET = withRequestLog('customer:route-change:GET', get);
export const PATCH = withRequestLog('customer:route-change:PATCH', patch);
