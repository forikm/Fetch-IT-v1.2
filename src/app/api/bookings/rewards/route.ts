import { NextRequest, NextResponse } from "next/server";
import { exchangeReward, rewardWallet, rewardsEnabled } from "@/lib/booking-rewards";
import { CustomerError, customerErrorResponse, requireCustomer } from "@/lib/customer-access";
import { db } from "@/lib/db";
import { limitRequests, RateLimitError, withRequestLog } from "@/lib/request-guard";
import { isRewardSku, type RewardsView } from "@/lib/reward-policy";

const headers = { "Cache-Control": "private, no-store" };

export async function GET() {
  try {
    const session = await requireCustomer();
    const wallet: RewardsView = rewardsEnabled()
      ? await db.$transaction(tx => rewardWallet(tx, session.uid), { isolationLevel: "RepeatableRead" })
      : { enabled: false, points: 0, vouchers: [] };
    return NextResponse.json(wallet, { headers });
  } catch (error) {
    return customerErrorResponse(error);
  }
}

async function post(request: NextRequest) {
  try {
    const session = await requireCustomer();
    const body = await request.json().catch(() => null);
    if (!isRewardSku(body?.sku)) throw new CustomerError("Choose a reward from the store.", 400);
    await limitRequests("customer:reward-exchange", session.uid, 20, 60_000);
    const wallet = await exchangeReward(db, session.uid, body.sku, request.headers.get("Idempotency-Key"));
    return NextResponse.json(wallet, { headers });
  } catch (error) {
    if (error instanceof RateLimitError) throw error;
    return customerErrorResponse(error);
  }
}

export const POST = withRequestLog("customer:rewards:POST", post);
