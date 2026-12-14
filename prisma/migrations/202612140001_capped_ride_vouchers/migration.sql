BEGIN;
SET LOCAL lock_timeout = '5s';

-- Preserve legacy full-fare rewards. A partial standard ride requires a
-- redeemed voucher and must equal the cap for the booked vehicle.
ALTER TABLE "Booking"
  DROP CONSTRAINT "Booking_reward_amount_check",
  ADD CONSTRAINT "Booking_reward_amount_check" CHECK (
    CASE
      WHEN "rewardStamps" IS NULL THEN "rewardDiscount" = 0 AND "rewardVoucherId" IS NULL
      WHEN "rewardStamps" = 5 THEN ("paymentMethod" = 'CASH' OR
        ("paymentMethod" IN ('DEMO_GCASH', 'DEMO_MAYA', 'DEMO_BANK') AND "rewardVoucherId" IS NOT NULL)) AND "rewardDiscount" > 0 AND "rewardDiscount" < "totalFare"
      WHEN "rewardStamps" = 20 THEN "type" = 'RIDE' AND "totalFare" > 0 AND
        ("paymentMethod" = 'CASH' OR ("paymentMethod" IN ('DEMO_GCASH', 'DEMO_MAYA', 'DEMO_BANK') AND "rewardDiscount" < "totalFare")) AND (
        ("rewardVoucherId" IS NULL AND "rewardDiscount" = "totalFare") OR
        ("rewardVoucherId" IS NOT NULL AND "rewardDiscount" > 0 AND
          "rewardDiscount" = LEAST("totalFare", CASE "vehicleClass"
            WHEN 'MOTORCYCLE' THEN 60
            WHEN 'TRICYCLE' THEN 50
            WHEN 'SEDAN' THEN 130
            ELSE 0
          END))
      )
      ELSE FALSE
    END
  );

COMMIT;
