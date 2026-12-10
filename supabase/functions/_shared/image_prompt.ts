// Prompts for the generic meal photos (smooth-endpoint).
//
// The original prompt was one template for everything — "main food on a
// plate, sides in small bowls, on a white plastic tray" — fed only the title.
// So a side counter's "Frisches Möhrengemüse" became a carrot main course
// with invented companion bowls, a dessert landed on a dinner plate, and the
// real accompaniments ("Vegane Jägersauce, Zitronenecke") never reached the
// model at all. The framing now follows the course and the listed sides are
// part of the prompt.
//
// Since 2026-12-07 the real sides of a main (fries, potatoes, salads) have
// pictures of their own, shown next to the dish in the app, so a main's photo
// is the dish alone on its plate: only what belongs on it (sauce, dip,
// garnish) is drawn, no side bowls and no tray.

import { Course, isNonDishEntry, isRealSide, withoutMenuLabel } from './menu.ts';
import { stripAllergenParens } from './text.ts';

export interface PromptMeal {
  /** Clean German title (allergen codes stripped). */
  title: string;
  titleEn?: string | null;
  course?: Course | string | null;
  sides?: string[] | null;
}

const BASE = 'High-quality food photo on a plain white background, German university canteen style.';
const CLOSING = 'No text, no labels, no people, no hands.';
const MAX_SIDES = 4;

// Optional extras ("zusätzlich Geflügelwürstchen") and the unspecified
// HAWK "Tagesdessert" aren't on the plate in a way the model can draw.
const SKIP_SIDE_RE = /^(zusätzlich|additional)\b|tagesdessert|dessert of the day/i;

function dishName(m: PromptMeal): string {
  // The dish, not the occasion: "Weihnachtsmenü" in the prompt draws decoration.
  const title = withoutMenuLabel(m.title);
  const en = m.titleEn ? withoutMenuLabel(stripAllergenParens(m.titleEn)) : '';
  return en && en.toLowerCase() !== title.toLowerCase() ? `${title} (${en})` : title;
}

/** null when the entry isn't food (closed-day placeholder) or has no title. */
export function buildImagePrompt(m: PromptMeal): string | null {
  const title = m.title.trim();
  if (!title || isNonDishEntry(title, '')) return null;
  const dish = dishName({ ...m, title });
  const listed = (m.sides ?? []).filter((s) => s && !SKIP_SIDE_RE.test(s));
  const sides = listed.slice(0, MAX_SIDES);
  // Sauces, dips and garnish: what a main or soup is served with on the plate.
  const onPlate = listed.filter((s) => !isRealSide(s)).slice(0, MAX_SIDES);

  switch (m.course) {
    case 'side':
      return `${BASE} A single side-dish portion in a small white bowl: ${dish}. ` +
        `Only this one item — no main course, no tray, no other bowls. ${CLOSING}`;
    case 'salad':
      return `${BASE} A single portion of salad in a white bowl: ${dish}. ` +
        `Only this salad — no other dishes, no tray. ${CLOSING}`;
    case 'dessert': {
      const topping = sides.length ? `, served with ${sides[0]}` : '';
      return `${BASE} A single dessert portion in a small glass bowl: ${dish}${topping}. ` +
        `Only this dessert — no other dishes, no tray. ${CLOSING}`;
    }
    case 'soup': {
      const beside = onPlate.length ? ` Next to the bowl: ${onPlate.join('; ')}.` : '';
      return `${BASE} A deep white bowl of ${dish}.${beside} ` +
        `No other food. ${CLOSING}`;
    }
    default: {
      const withSauce = onPlate.length ? ` On the same plate: ${onPlate.join('; ')}.` : '';
      return `${BASE} The main dish on a plate: ${dish}.${withSauce} ` +
        `Only this dish — no side dishes, no bowls, no tray, no drinks or cutlery. ${CLOSING}`;
    }
  }
}
