import { NextResponse } from "next/server";
import { findRideBookingConflict } from "@/lib/active-passenger-ride";
import { customerErrorResponse, requireCustomer } from "@/lib/customer-access";
import { db } from "@/lib/db";

export async function GET() {
  try {
    const session = await requireCustomer();
    const conflict = await findRideBookingConflict(db, session.uid);
    return NextResponse.json({ conflict }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return customerErrorResponse(error);
  }
}
