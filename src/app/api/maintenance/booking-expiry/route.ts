import { timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { expireUnansweredRequests } from "@/lib/dispatch";

const headers = { "Cache-Control": "private, no-store" };

export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  const supplied = Buffer.from(request.headers.get("authorization") ?? "");
  const expected = Buffer.from("Bearer " + secret);
  if (!secret || supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers });
  }

  const cutoff = process.env.BOOKING_EXPIRY_FROM;
  if (!cutoff) return NextResponse.json({ enabled: false, expired: 0 }, { headers });
  const createdSince = new Date(cutoff);
  if (!Number.isFinite(createdSince.getTime()) || createdSince.toISOString() !== cutoff) {
    return NextResponse.json({ error: "Invalid booking expiry rollout timestamp." }, { status: 503, headers });
  }

  const expired = await expireUnansweredRequests(db, new Date(), createdSince);
  return NextResponse.json({ enabled: true, expired }, { headers });
}
