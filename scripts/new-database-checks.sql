-- New, empty database only. Run with psql -X -v ON_ERROR_STOP=1, in the
-- same transaction as the generated schema and trigger installation.
SELECT set_config('botdesk.expected_database', :'expected_database', true);
DO $$
BEGIN
  IF current_database() <> current_setting('botdesk.expected_database')
     OR current_database() IN ('postgres', 'template0', 'template1')
     OR current_schema() IS DISTINCT FROM 'public'
     OR EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
       WHERE n.nspname NOT IN ('pg_catalog', 'information_schema')
         AND n.nspname NOT LIKE 'pg_toast%' AND c.relkind IN ('r','p','m','f','v','S'))
     OR EXISTS (SELECT 1 FROM pg_proc WHERE pronamespace='public'::regnamespace) THEN
    RAISE EXCEPTION 'Expected a new, empty database. No installation performed.';
  END IF;
END $$;
