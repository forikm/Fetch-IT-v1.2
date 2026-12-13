-- Admin queues the offer in the booking transaction. The post-response
-- worker claims tasks with RETURNING * and updates only delivery progress.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'fetch_admin_login') THEN
    EXECUTE format(
      'GRANT SELECT,
         INSERT ("id", "bookingId", "riderId", "kind"),
         UPDATE ("leaseUntil", "attempts", "processedAt", "cursor", "nextAttemptAt")
       ON TABLE %I."RiderNotificationTask" TO fetch_admin_login',
      current_schema()
    );
  END IF;
END $$;
