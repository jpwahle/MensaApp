-- Community photos and ratings (2026-12-03).
--
-- Guests can photograph the dish they were served and rate it. Dishes are
-- keyed by meals.id — one row per upstream dish (`external_id`), so a dish
-- that comes back next month keeps its photos and ratings. Side dishes and
-- desserts have no row of their own (they're names inside meals.sides /
-- meals.alternatives), so their photos are keyed by the same name slug the
-- generated side photos use (mensa-food/sides/<key>.jpg) and collected in
-- `side_dishes`.
--
-- The app has no sign-in. Each install sends a random device id (UUID kept in
-- its settings); it dedupes ratings and rate-limits uploads, nothing more.
--
-- Nothing here is writable with the anon key:
--   • photos only arrive through the meal-photo-upload edge function (service
--     role), after the OpenAI Decisions check;
--   • ratings only through rate_meal() below.
-- The app reads dish results from columns on `meals`, which its existing
-- `meal_dates?select=*,meals(*)` query already returns, and side photos from
-- `side_dishes`.

ALTER TABLE public.meals
  -- Approved guest photos, newest first, at most 10 (mensa-food/community/…).
  -- Shown before the generated image. Maintained by trigger.
  ADD COLUMN IF NOT EXISTS photo_paths            text[]  NOT NULL DEFAULT '{}',
  -- Our own ratings. The upstream `rating_avg` stays as it is and is shown
  -- only while a dish has no rating of ours.
  ADD COLUMN IF NOT EXISTS community_rating_avg   real,
  ADD COLUMN IF NOT EXISTS community_rating_count integer NOT NULL DEFAULT 0;

-- Side dishes and desserts that have guest photos. `key` is the photo slug of
-- the name (MenuStructure.sideImagePath / sideImageFile without "sides/" and
-- ".jpg"). Rows appear with their first photo; readable by everyone.
CREATE TABLE IF NOT EXISTS public.side_dishes (
  key          text        PRIMARY KEY,
  name         text        NOT NULL,
  photo_paths  text[]      NOT NULL DEFAULT '{}',  -- newest first, at most 10
  updated_at   timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.side_dishes ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Enable read access for all users" ON public.side_dishes;
CREATE POLICY "Enable read access for all users" ON public.side_dishes FOR SELECT USING (true);

-- ───── Photos ─────

CREATE TABLE IF NOT EXISTS public.meal_photos (
  id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  -- Exactly one of: the dish, or the side dish / dessert by key.
  meal_id       uuid        REFERENCES public.meals(id) ON DELETE CASCADE,
  side_key      text,
  side_name     text,
  meal_date_id  uuid        REFERENCES public.meal_dates(id) ON DELETE SET NULL,
  device_id     text        NOT NULL,
  -- approved: live in the app. rejected: failed the check, image not stored.
  -- hidden: taken down by hand (`update meal_photos set status = 'hidden'
  -- where id = …`); the trigger takes it out of the gallery.
  status        text        NOT NULL CHECK (status IN ('approved', 'rejected', 'hidden')),
  reason        text,       -- rejection code the app showed (not_food, unsure, …)
  path          text,       -- storage path in mensa-food; null when rejected
  bytes         integer,
  verdict       jsonb,      -- Decisions answer, for tuning the thresholds
  created_at    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT meal_photos_one_subject CHECK ((meal_id IS NULL) <> (side_key IS NULL))
);

CREATE INDEX IF NOT EXISTS meal_photos_meal_latest
  ON public.meal_photos (meal_id, created_at DESC) WHERE status = 'approved';
CREATE INDEX IF NOT EXISTS meal_photos_side_latest
  ON public.meal_photos (side_key, created_at DESC) WHERE status = 'approved';
CREATE INDEX IF NOT EXISTS meal_photos_device_recent
  ON public.meal_photos (device_id, created_at DESC);
CREATE INDEX IF NOT EXISTS meal_photos_recent
  ON public.meal_photos (created_at DESC);

-- RLS on, no policies: only the service role reads or writes.
ALTER TABLE public.meal_photos ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.latest_photo_paths(p_meal_id uuid, p_side_key text) RETURNS text[]
LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT COALESCE(array_agg(path ORDER BY created_at DESC), '{}')
    FROM (SELECT path, created_at FROM public.meal_photos
           WHERE status = 'approved' AND path IS NOT NULL
             AND (meal_id = p_meal_id OR side_key = p_side_key)
           ORDER BY created_at DESC
           LIMIT 10) latest
$$;

CREATE OR REPLACE FUNCTION public.refresh_photo_paths() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  rows_ public.meal_photos[];
  r public.meal_photos;
BEGIN
  IF TG_OP = 'DELETE' THEN
    rows_ := ARRAY[OLD];
  ELSIF TG_OP = 'UPDATE' THEN
    rows_ := ARRAY[OLD, NEW];
  ELSE
    rows_ := ARRAY[NEW];
  END IF;
  FOREACH r IN ARRAY rows_ LOOP
    IF r.meal_id IS NOT NULL THEN
      UPDATE public.meals SET photo_paths = public.latest_photo_paths(r.meal_id, NULL) WHERE id = r.meal_id;
    ELSIF r.side_key IS NOT NULL THEN
      INSERT INTO public.side_dishes AS sd (key, name, photo_paths)
      VALUES (r.side_key, COALESCE(r.side_name, r.side_key), public.latest_photo_paths(NULL, r.side_key))
      ON CONFLICT (key) DO UPDATE SET photo_paths = EXCLUDED.photo_paths, updated_at = now();
    END IF;
  END LOOP;
  RETURN NULL;
END $$;

DROP TRIGGER IF EXISTS meal_photos_refresh_paths ON public.meal_photos;
CREATE TRIGGER meal_photos_refresh_paths
AFTER INSERT OR UPDATE OF status, path, meal_id, side_key OR DELETE ON public.meal_photos
FOR EACH ROW EXECUTE FUNCTION public.refresh_photo_paths();

-- ───── Ratings ─────

CREATE TABLE IF NOT EXISTS public.meal_ratings (
  meal_id     uuid        NOT NULL REFERENCES public.meals(id) ON DELETE CASCADE,
  device_id   text        NOT NULL,
  stars       smallint    NOT NULL CHECK (stars BETWEEN 1 AND 5),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (meal_id, device_id)
);

ALTER TABLE public.meal_ratings ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.refresh_meal_rating() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  m uuid := COALESCE(NEW.meal_id, OLD.meal_id);
BEGIN
  UPDATE public.meals AS ml
     SET community_rating_avg   = agg.avg_stars,
         community_rating_count = agg.n
    FROM (SELECT avg(stars)::real AS avg_stars, count(*)::int AS n
            FROM public.meal_ratings WHERE meal_id = m) AS agg
   WHERE ml.id = m;
  RETURN NULL;
END $$;

DROP TRIGGER IF EXISTS meal_ratings_refresh ON public.meal_ratings;
CREATE TRIGGER meal_ratings_refresh
AFTER INSERT OR UPDATE OF stars OR DELETE ON public.meal_ratings
FOR EACH ROW EXECUTE FUNCTION public.refresh_meal_rating();

-- Rate a dish (1–5) or change your rating. Only dishes that have already been
-- served somewhere — today or earlier, Göttingen time — can be rated, so
-- nobody rates next week's plan. Returns the dish's new average and count.
CREATE OR REPLACE FUNCTION public.rate_meal(p_meal_id uuid, p_device_id text, p_stars integer)
RETURNS TABLE (community_rating_avg real, community_rating_count integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF p_stars IS NULL OR p_stars NOT BETWEEN 1 AND 5 THEN
    RAISE EXCEPTION 'stars must be between 1 and 5' USING ERRCODE = '22023';
  END IF;
  IF p_device_id IS NULL OR p_device_id !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    RAISE EXCEPTION 'invalid device id' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.meal_dates
     WHERE meal_id = p_meal_id
       AND served_on <= (now() AT TIME ZONE 'Europe/Berlin')::date
  ) THEN
    RAISE EXCEPTION 'meal has not been served yet' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.meal_ratings (meal_id, device_id, stars)
  VALUES (p_meal_id, p_device_id, p_stars)
  ON CONFLICT (meal_id, device_id)
  DO UPDATE SET stars = EXCLUDED.stars, updated_at = now();

  RETURN QUERY
    SELECT m.community_rating_avg, m.community_rating_count
      FROM public.meals m WHERE m.id = p_meal_id;
END $$;

REVOKE ALL ON FUNCTION public.rate_meal(uuid, text, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rate_meal(uuid, text, integer) TO anon, authenticated, service_role;

-- The trigger functions are SECURITY DEFINER so they can update `meals`
-- under RLS; they are not meant to be called through the API.
REVOKE ALL ON FUNCTION public.refresh_photo_paths() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.latest_photo_paths(uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.refresh_meal_rating() FROM PUBLIC, anon, authenticated;
