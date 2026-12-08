import { pickupProgress } from "./pickup-progress";

/** Publish the current stage without exposing internal booking events. */
export function bookingWithPickupStage<T extends Parameters<typeof pickupProgress>[0]>(booking: T) {
  const { events, ...details } = booking;
  return { ...details, pickupStage: pickupProgress({ ...details, events })?.stage ?? null };
}
