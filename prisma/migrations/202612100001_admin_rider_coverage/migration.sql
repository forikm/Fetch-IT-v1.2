DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'fetch_staff_runtime') THEN
    EXECUTE format('GRANT UPDATE ("riderCoverageAreas") ON TABLE %I."User" TO fetch_staff_runtime', current_schema());
  END IF;
END $$;
