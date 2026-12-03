-- Close abandoned calendar work after one week while preserving its full history.

CREATE EXTENSION IF NOT EXISTS pg_cron WITH SCHEMA pg_catalog;

CREATE OR REPLACE FUNCTION public.expire_stale_calendar_activities()
RETURNS integer
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  expired_count integer := 0;
BEGIN
  WITH expired AS (
    UPDATE public.calendar_activities
       SET workflow_status = 'cancelled',
           cancellation_reason = 'Vencida automáticamente después de 7 días.',
           cancelled_at = now(),
           cancelled_by_profile_id = NULL,
           version = version + 1,
           updated_at = now()
     WHERE workflow_status IN ('planned', 'in_progress', 'waiting')
       AND COALESCE(due_at, remind_at, starts_at) <= now() - interval '7 days'
     RETURNING id, empresa_id, version - 1 AS previous_version, version AS resulting_version
  ), audited AS (
    INSERT INTO public.calendar_activity_events (
      activity_id,
      empresa_id,
      actor_profile_id,
      event_type,
      previous_version,
      resulting_version,
      payload
    )
    SELECT
      id,
      empresa_id,
      NULL,
      'auto_cancelled_expired',
      previous_version,
      resulting_version,
      jsonb_build_object(
        'reason', 'Vencida automáticamente después de 7 días.',
        'retentionDays', 7
      )
    FROM expired
    RETURNING 1
  )
  SELECT count(*)::integer INTO expired_count FROM audited;

  RETURN expired_count;
END
$$;

REVOKE ALL ON FUNCTION public.expire_stale_calendar_activities()
  FROM PUBLIC, anon, authenticated, service_role, starlim_app;

-- These trigger helpers are internal database plumbing, not public RPCs.
REVOKE ALL ON FUNCTION public.sync_legacy_recordatorio_to_calendar()
  FROM PUBLIC, anon, authenticated, service_role, starlim_app;
REVOKE ALL ON FUNCTION public.sync_legacy_tarea_to_calendar()
  FROM PUBLIC, anon, authenticated, service_role, starlim_app;

DO $migration$
DECLARE
  existing_job bigint;
BEGIN
  SELECT jobid INTO existing_job
  FROM cron.job
  WHERE jobname = 'starlim-expire-stale-calendar-daily';

  IF existing_job IS NOT NULL THEN
    PERFORM cron.unschedule(existing_job);
  END IF;

  PERFORM cron.schedule(
    'starlim-expire-stale-calendar-daily',
    '15 3 * * *',
    $job$SELECT public.expire_stale_calendar_activities();$job$
  );
END
$migration$;

-- Apply the retention rule immediately as well as on the daily schedule.
SELECT public.expire_stale_calendar_activities();
