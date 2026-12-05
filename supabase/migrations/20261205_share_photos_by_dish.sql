-- Guest photos belong to the dish, not to one row of it.
--
-- `meals` has one row per variant of a dish: same name, but other sides,
-- allergen codes or canteen ("Goldbraun gebratenes Hähnchenschnitzel" has
-- 12). The app already treats rows with the same clean title as one dish
-- (last served, dish stats), and the generated image is shared by name.
-- Photos were filed under the single row they were taken for, so the next
-- time the dish came round it had none. Now every row of a dish carries the
-- dish's newest photos, including rows the scrapers add later.

-- The dish a row belongs to: its clean title, or the raw title when that is
-- empty. Matches the app's `cleanTitle.ifBlank { title }`.
CREATE OR REPLACE FUNCTION public.dish_key(p_clean_title text, p_title text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT COALESCE(NULLIF(btrim(p_clean_title), ''), p_title)
$$;

CREATE INDEX IF NOT EXISTS meals_dish_key ON public.meals (public.dish_key(clean_title, title));

-- Newest approved photos of a dish, from all its rows, at most 10.
CREATE OR REPLACE FUNCTION public.dish_photo_paths(p_dish text) RETURNS text[]
LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT COALESCE(array_agg(path ORDER BY created_at DESC), '{}')
    FROM (SELECT p.path, p.created_at
            FROM public.meals m
            JOIN public.meal_photos p ON p.meal_id = m.id
           WHERE public.dish_key(m.clean_title, m.title) = p_dish
             AND p.status = 'approved' AND p.path IS NOT NULL
           ORDER BY p.created_at DESC
           LIMIT 10) latest
$$;

-- Writes a dish's photos onto all of its rows.
CREATE OR REPLACE FUNCTION public.refresh_dish_photos(p_dish text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  paths text[];
BEGIN
  IF p_dish IS NULL THEN RETURN; END IF;
  paths := public.dish_photo_paths(p_dish);
  UPDATE public.meals
     SET photo_paths = paths
   WHERE public.dish_key(clean_title, title) = p_dish
     AND photo_paths IS DISTINCT FROM paths;
END $$;

-- A photo was added, approved, hidden or deleted: refresh its dish (or side).
CREATE OR REPLACE FUNCTION public.refresh_photo_paths() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  rows_ public.meal_photos[];
  r public.meal_photos;
  dish text;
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
      SELECT public.dish_key(clean_title, title) INTO dish FROM public.meals WHERE id = r.meal_id;
      IF dish IS NOT NULL THEN
        PERFORM public.refresh_dish_photos(dish);
      ELSIF r.path IS NOT NULL THEN
        -- Its dish row was deleted (the photo goes with it): drop the photo
        -- from the dish's other rows.
        UPDATE public.meals SET photo_paths = array_remove(photo_paths, r.path)
         WHERE r.path = ANY (photo_paths);
      END IF;
    ELSIF r.side_key IS NOT NULL THEN
      INSERT INTO public.side_dishes AS sd (key, name, photo_paths)
      VALUES (r.side_key, COALESCE(r.side_name, r.side_key), public.latest_photo_paths(NULL, r.side_key))
      ON CONFLICT (key) DO UPDATE SET photo_paths = EXCLUDED.photo_paths, updated_at = now();
    END IF;
  END LOOP;
  RETURN NULL;
END $$;

-- A new row of a dish starts with the dish's photos.
CREATE OR REPLACE FUNCTION public.meals_inherit_photos() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  NEW.photo_paths := public.dish_photo_paths(public.dish_key(NEW.clean_title, NEW.title));
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS meals_inherit_photos ON public.meals;
CREATE TRIGGER meals_inherit_photos
BEFORE INSERT ON public.meals
FOR EACH ROW EXECUTE FUNCTION public.meals_inherit_photos();

-- A row moved to another dish (its title was cleaned up): refresh both.
-- The scrapers' upserts list title and clean_title on every run, so this
-- only fires when the dish actually changes.
CREATE OR REPLACE FUNCTION public.meals_dish_changed() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM public.refresh_dish_photos(public.dish_key(OLD.clean_title, OLD.title));
  PERFORM public.refresh_dish_photos(public.dish_key(NEW.clean_title, NEW.title));
  RETURN NULL;
END $$;

DROP TRIGGER IF EXISTS meals_dish_changed ON public.meals;
CREATE TRIGGER meals_dish_changed
AFTER UPDATE OF clean_title, title ON public.meals
FOR EACH ROW
WHEN (public.dish_key(OLD.clean_title, OLD.title) IS DISTINCT FROM public.dish_key(NEW.clean_title, NEW.title))
EXECUTE FUNCTION public.meals_dish_changed();

-- Backfill: every dish that already has photos.
DO $$
DECLARE
  d text;
BEGIN
  FOR d IN
    SELECT DISTINCT public.dish_key(m.clean_title, m.title)
      FROM public.meal_photos p JOIN public.meals m ON m.id = p.meal_id
     WHERE p.status = 'approved'
  LOOP
    PERFORM public.refresh_dish_photos(d);
  END LOOP;
END $$;

-- Internal helpers, not part of the API.
REVOKE ALL ON FUNCTION public.dish_photo_paths(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.refresh_dish_photos(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.meals_inherit_photos() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.meals_dish_changed() FROM PUBLIC, anon, authenticated;
