import { NextRequest, NextResponse } from "next/server";
import { customerErrorResponse, requireCustomer } from "@/lib/customer-access";
import { db } from "@/lib/db";
import { handleXenditCheckout } from "@/lib/online-checkout";
import { PaymentError } from "@/lib/payments";
import { limitRequests, RateLimitError, withRequestLog } from "@/lib/request-guard";

async function post(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireCustomer();
    await limitRequests("customer:checkout-xendit", session.uid, 30, 60_000);
    const body = await req.json().catch(() => null);
    if (body?.action !== "start" && body?.action !== "check") throw new PaymentError("Choose a valid checkout action.");
    const result = await handleXenditCheckout(db, (await params).id, session, body.action);
    return NextResponse.json(result, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    if (error instanceof RateLimitError) throw error;
    if (error instanceof PaymentError) return NextResponse.json({ error: error.message }, { status: error.status });
    return customerErrorResponse(error);
  }
}

export const POST = withRequestLog("customer:checkout-xendit:POST", post);
