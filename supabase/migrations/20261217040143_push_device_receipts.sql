-- Apple/Web Push acknowledges provider acceptance, not display on the phone.
-- Keep both stages and allow one delayed retry when the device never confirms.

ALTER TABLE public.push_notification_deliveries
  ADD COLUMN device_received_at timestamptz,
  ADD COLUMN send_attempts smallint NOT NULL DEFAULT 1,
  ADD COLUMN last_sent_at timestamptz NOT NULL DEFAULT now(),
  ADD CONSTRAINT push_notification_deliveries_attempts_check
    CHECK (send_attempts BETWEEN 1 AND 2);

-- Rows accepted before device receipts existed cannot prove display status.
-- Mark them exhausted so deploying this migration never replays old reminders.
UPDATE public.push_notification_deliveries
SET send_attempts = 2
WHERE delivered_at IS NOT NULL;

CREATE INDEX push_notification_deliveries_unconfirmed_idx
  ON public.push_notification_deliveries (last_sent_at)
  WHERE delivered_at IS NOT NULL
    AND device_received_at IS NULL
    AND send_attempts < 2;
