-- Forward-only guest deadlines. Do not guess an instant from ambiguous historical wall times.
ALTER TABLE public.bookings
  ADD COLUMN hold_created_at timestamptz,
  ADD COLUMN hold_expires_at timestamptz,
  ADD CONSTRAINT bookings_absolute_hold_check CHECK (
    (hold_created_at IS NULL AND hold_expires_at IS NULL)
    OR (hold_created_at IS NOT NULL AND hold_expires_at IS NOT NULL
      AND isfinite(hold_created_at) AND isfinite(hold_expires_at)
      AND hold_expires_at = hold_created_at + interval '5 minutes'
      AND booking_type='customer' AND hold_token_hash IS NOT NULL
      AND user_id IS NULL AND guest_email IS NOT NULL
      AND staff_created_at IS NULL AND customer_created_at IS NULL)
  );

-- Preserve the legacy fallback; all newly created guest holds use absolute instants.
CREATE OR REPLACE FUNCTION public.booking_blocks_place(booking_row public.bookings, at_instant timestamptz)
RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT public.booking_blocks_place(booking_row.booking_type, booking_row.status,
   CASE WHEN COALESCE(booking_row.customer_expires_at,booking_row.staff_expires_at,booking_row.hold_expires_at) IS NULL
     THEN booking_row.expiry_time
     ELSE COALESCE(booking_row.customer_expires_at,booking_row.staff_expires_at,booking_row.hold_expires_at) AT TIME ZONE 'UTC' END,
   at_instant AT TIME ZONE CASE
     WHEN COALESCE(booking_row.customer_expires_at,booking_row.staff_expires_at,booking_row.hold_expires_at) IS NULL
     THEN 'Europe/Helsinki' ELSE 'UTC' END)
$$;

-- A privileged deadline update must still run the existing atomic overlap guard.
DROP TRIGGER trg_guard_booking_allocation ON public.bookings;
CREATE TRIGGER trg_guard_booking_allocation
  BEFORE UPDATE OF status, expiry_time, hold_created_at, hold_expires_at, screening_id, booking_type ON public.bookings
  FOR EACH ROW EXECUTE FUNCTION public.guard_booking_allocation();
