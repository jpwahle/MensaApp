-- Photo reports (2026-12-04), on top of 20261203_community_photos_ratings.
--
-- Any guest can report a photo from the app (Google Play's user-generated
-- content policy asks for that). Reports from two different installs take a
-- photo down at once; a report by the install that uploaded it takes it down
-- straight away (that's how you remove your own photo). Every report is
-- listed in `photo_reports_open` for a look by hand, and an install with two
-- photos taken down can't upload any more (meal-photo-upload).
--
-- meal_photos.status 'hidden' now comes with a reason:
--   'reported'  taken down after guests' reports,
--   'withdrawn' reported by its own uploader (doesn't count towards the ban),
--   anything you set by hand.

-- Set when you've looked at a reported photo and put it back
-- (`update meal_photos set status = 'approved', reviewed_at = now() where id = …`):
-- only reports after that count.
ALTER TABLE public.meal_photos ADD COLUMN IF NOT EXISTS reviewed_at timestamptz;

-- The app reports photos by their storage path.
CREATE UNIQUE INDEX IF NOT EXISTS meal_photos_path
  ON public.meal_photos (path) WHERE path IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.photo_reports (
  photo_id    uuid        NOT NULL REFERENCES public.meal_photos(id) ON DELETE CASCADE,
  device_id   text        NOT NULL,
  reason      text        NOT NULL CHECK (reason IN ('inappropriate', 'not_food', 'privacy', 'other')),
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (photo_id, device_id)
);

CREATE INDEX IF NOT EXISTS photo_reports_device_recent
  ON public.photo_reports (device_id, created_at DESC);

-- RLS on, no policies: only report_photo() and the service role write or read.
ALTER TABLE public.photo_reports ENABLE ROW LEVEL SECURITY;

-- Reports a photo by its storage path (what the app has). Returns true when
-- the photo is no longer shown.
CREATE OR REPLACE FUNCTION public.report_photo(p_path text, p_device_id text, p_reason text)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  photo public.meal_photos;
  reports integer;
BEGIN
  IF p_device_id IS NULL OR p_device_id !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    RAISE EXCEPTION 'invalid device id' USING ERRCODE = '22023';
  END IF;
  IF p_reason IS NULL OR p_reason NOT IN ('inappropriate', 'not_food', 'privacy', 'other') THEN
    RAISE EXCEPTION 'invalid reason' USING ERRCODE = '22023';
  END IF;
  -- Enough for anyone going through a day's photos; stops a script.
  IF (SELECT count(*) FROM public.photo_reports
       WHERE device_id = p_device_id AND created_at > now() - interval '1 day') >= 30 THEN
    RAISE EXCEPTION 'too many reports' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO photo FROM public.meal_photos WHERE path = p_path AND status = 'approved';
  IF NOT FOUND THEN
    RETURN true; -- already down (or never was a photo)
  END IF;

  INSERT INTO public.photo_reports (photo_id, device_id, reason)
  VALUES (photo.id, p_device_id, p_reason)
  ON CONFLICT (photo_id, device_id) DO UPDATE SET reason = EXCLUDED.reason;

  IF photo.device_id = p_device_id THEN
    UPDATE public.meal_photos SET status = 'hidden', reason = 'withdrawn' WHERE id = photo.id;
    RETURN true;
  END IF;

  SELECT count(*) INTO reports FROM public.photo_reports
   WHERE photo_id = photo.id AND created_at > COALESCE(photo.reviewed_at, '-infinity');
  IF reports >= 2 THEN
    UPDATE public.meal_photos SET status = 'hidden', reason = 'reported' WHERE id = photo.id;
    RETURN true;
  END IF;
  RETURN false;
END $$;

REVOKE ALL ON FUNCTION public.report_photo(text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.report_photo(text, text, text) TO anon, authenticated, service_role;

-- Reported photos waiting for a look, newest report first. Public URL:
-- <SUPABASE_URL>/storage/v1/object/public/mensa-food/<path>
CREATE OR REPLACE VIEW public.photo_reports_open WITH (security_invoker = true) AS
SELECT p.id,
       p.status,
       COALESCE(m.title, p.side_name)          AS subject,
       p.path,
       count(*)::int                           AS reports,
       array_agg(DISTINCT r.reason)            AS reasons,
       max(r.created_at)                       AS last_report,
       p.created_at                            AS uploaded_at
  FROM public.meal_photos p
  JOIN public.photo_reports r
    ON r.photo_id = p.id AND r.created_at > COALESCE(p.reviewed_at, '-infinity')
  LEFT JOIN public.meals m ON m.id = p.meal_id
 GROUP BY p.id, m.title
 ORDER BY last_report DESC;

REVOKE ALL ON public.photo_reports_open FROM PUBLIC, anon, authenticated;
