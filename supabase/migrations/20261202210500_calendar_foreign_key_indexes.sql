-- Cover calendar foreign keys whose existing tenant-first indexes are optimized
-- for application queries but cannot support direct FK maintenance efficiently.

CREATE INDEX IF NOT EXISTS calendar_activities_assignee_profile_idx
  ON public.calendar_activities (assignee_profile_id);

CREATE INDEX IF NOT EXISTS calendar_activities_cancelled_by_profile_idx
  ON public.calendar_activities (cancelled_by_profile_id);

CREATE INDEX IF NOT EXISTS calendar_activities_completed_by_profile_idx
  ON public.calendar_activities (completed_by_profile_id);

CREATE INDEX IF NOT EXISTS calendar_activities_creator_profile_idx
  ON public.calendar_activities (creator_profile_id);

CREATE INDEX IF NOT EXISTS calendar_activities_owner_profile_idx
  ON public.calendar_activities (owner_profile_id);

CREATE INDEX IF NOT EXISTS calendar_activity_events_actor_profile_idx
  ON public.calendar_activity_events (actor_profile_id);
