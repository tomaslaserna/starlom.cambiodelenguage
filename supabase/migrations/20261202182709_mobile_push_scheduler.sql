-- Vercel Hobby only schedules cron jobs daily. Supabase Cron provides the
-- five-minute precision required by calendar reminders without a plan upgrade.

CREATE EXTENSION IF NOT EXISTS pg_cron WITH SCHEMA pg_catalog;
CREATE EXTENSION IF NOT EXISTS pg_net WITH SCHEMA extensions;

DO $migration$
DECLARE
  existing_job bigint;
BEGIN
  SELECT jobid INTO existing_job
  FROM cron.job
  WHERE jobname = 'starlim-mobile-push-every-five-minutes';

  IF existing_job IS NOT NULL THEN
    PERFORM cron.unschedule(existing_job);
  END IF;

  PERFORM cron.schedule(
    'starlim-mobile-push-every-five-minutes',
    '*/5 * * * *',
    $job$
      SELECT net.http_get(
        url := (
          SELECT decrypted_secret
          FROM vault.decrypted_secrets
          WHERE name = 'starlim_push_cron_url'
          LIMIT 1
        ),
        headers := jsonb_build_object(
          'Authorization',
          'Bearer ' || (
            SELECT decrypted_secret
            FROM vault.decrypted_secrets
            WHERE name = 'starlim_push_cron_secret'
            LIMIT 1
          )
        ),
        timeout_milliseconds := 15000
      ) AS request_id;
    $job$
  );
END
$migration$;
