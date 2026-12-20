-- Owner decision 2026-12-20: the first-pitch verification / outreach-basis / draft-review gate is removed.
-- booking-mail no longer calls this function.
drop function if exists public.booking_pitch_send_review(jsonb,uuid);
