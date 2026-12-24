-- Provisioned only in the disposable Compose database, never by the reset code.
COMMENT ON DATABASE demi_test IS 'DEMI_DISPOSABLE_INTEGRATION_DATABASE_V1';

-- Only the ephemeral Compose cluster runs this file. Exercise the actual migrations
-- with browser grants on these tables only, after earlier schema-wide hardening.
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;

CREATE FUNCTION public.fixture_account_session_grants() RETURNS event_trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF EXISTS (
    SELECT FROM pg_event_trigger_ddl_commands()
    WHERE object_type = 'table' AND object_identity = 'public."AccountSession"'
  ) THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON public."AccountSession" TO anon, authenticated;
    COMMENT ON EVENT TRIGGER fixture_account_session_grants IS 'browser grants applied';
  END IF;
  IF EXISTS (
    SELECT FROM pg_event_trigger_ddl_commands()
    WHERE object_type = 'table' AND object_identity = 'public."AccountSessionBoundary"'
  ) THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON public."AccountSessionBoundary" TO anon, authenticated;
    COMMENT ON EVENT TRIGGER fixture_account_session_grants IS 'browser grants applied';
  END IF;
  IF EXISTS (
    SELECT FROM pg_event_trigger_ddl_commands()
    WHERE object_type = 'table' AND object_identity = 'public."IdentityHashKeyState"'
  ) THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON public."IdentityHashKeyState" TO anon, authenticated;
  END IF;
END
$$;
CREATE EVENT TRIGGER fixture_account_session_grants ON ddl_command_end
  WHEN TAG IN ('CREATE TABLE') EXECUTE FUNCTION public.fixture_account_session_grants();
