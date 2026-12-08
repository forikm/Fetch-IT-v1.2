import { NextRequest, NextResponse } from "next/server";
import { requireCustomer, customerErrorResponse } from "@/lib/customer-access";
import { db } from "@/lib/db";
import { closeOnlineCheckout } from "@/lib/online-checkout";
import { PaymentError } from "@/lib/payments";
import { limitRequests, RateLimitError, withRequestLog } from "@/lib/request-guard";

export { POST } from "../../demo-checkouts/[id]/route";

async function patch(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireCustomer();
    await limitRequests("customer:checkout-close", session.uid, 20, 60_000);
    const result = await closeOnlineCheckout(db, (await params).id, session);
    return NextResponse.json(result, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    if (error instanceof RateLimitError) throw error;
    if (error instanceof PaymentError) return NextResponse.json({ error: error.message }, { status: error.status });
    return customerErrorResponse(error);
  }
}

export const PATCH = withRequestLog("customer:checkout-close:PATCH", patch);
