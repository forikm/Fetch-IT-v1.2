import { NextResponse } from "next/server";
import { isActiveBooking } from "@/lib/booking-status-query";
import { customerErrorResponse, requireCustomer } from "@/lib/customer-access";
import { db } from "@/lib/db";

export async function GET() {
  try {
    const session = await requireCustomer();
    const counts = await db.booking.groupBy({
      by: ["type", "status"],
      where: { customerId: session.uid },
      _count: { _all: true },
    });
    const overview = {
      RIDE: { active: 0, completed: 0 },
      DELIVERY: { active: 0, completed: 0 },
    };
    for (const { type, status, _count } of counts) {
      if (isActiveBooking(status)) overview[type].active += _count._all;
      if (status === "DELIVERED") overview[type].completed += _count._all;
    }
    return NextResponse.json(overview, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return customerErrorResponse(error);
  }
}
