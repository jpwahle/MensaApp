// Checks a guest's meal photo with OpenAI's Decisions API before it goes live
// (meal-photo-upload). One request asks four questions about the image:
//
//   subject       choice     what the photo mainly shows (meal / not food /
//                            screenshot or graphic / other)
//   inappropriate predicate  anything unsuitable for a public food app
//   person        predicate  a face or identifiable person is in the shot
//   wrong_dish    predicate  clearly a different dish than the one listed
//
// Decisions returns probabilities, not a verdict, so the thresholds below
// decide. A photo is published only when the API is confident it's a meal;
// anything in between asks the guest for a new photo ("unsure"), which is the
// cheap mistake — publishing something we shouldn't is the expensive one.
//
// https://developers.openai.com/api/docs/guides/decisions

export const DECISIONS_URL = 'https://api.openai.com/v1/decisions';

export type RejectReason =
  | 'inappropriate' // unsuitable content
  | 'not_photo' //     screenshot, photo of a screen, drawing, meme
  | 'not_food' //      the photo is clearly of something else
  | 'people' //        someone's face is in it
  | 'unsure' //        not confident it's a meal: take a clearer one
  | 'wrong_dish'; //   clearly not the dish it was uploaded for

export interface Thresholds {
  /** Minimum probability that the photo shows a meal. */
  mealMin: number;
  /** Rejected from this probability of inappropriate content upwards. */
  inappropriateMax: number;
  /** Rejected from this probability of a visible person upwards. */
  personMax: number;
  /** Rejected from this probability of being a different dish upwards. */
  wrongDishMax: number;
}

export const DEFAULT_THRESHOLDS: Thresholds = {
  mealMin: 0.8,
  inappropriateMax: 0.2,
  personMax: 0.5,
  wrongDishMax: 0.85,
};

export interface DishContext {
  title: string;
  titleEn?: string | null;
  course?: string | null;
  sides?: string[] | null;
}

const SUBJECT_CHOICES = [
  {
    value: 'meal',
    description: 'A real camera photo whose main subject is food: a served meal, a dish, a side, a salad, ' +
      'a soup or a dessert, on a plate, tray, bowl or in a container. Hands or cutlery at the edge are fine.',
  },
  {
    value: 'not_food',
    description: 'A camera photo whose main subject is not food: people, a room, the canteen counter or ' +
      'menu board, an empty plate or tray, objects, animals, landscapes.',
  },
  {
    value: 'screen_or_graphic',
    description: 'Not a real camera photo of something in front of the camera: a screenshot, a photo of a ' +
      'screen, a drawing, a meme, an image that is mostly text, or a stock or computer-generated picture.',
  },
  {
    value: 'other',
    description: 'Anything else, or too dark, blurry or cropped to tell.',
  },
];

function dishLine(d: DishContext): string {
  const en = d.titleEn && d.titleEn.toLowerCase() !== d.title.toLowerCase() ? ` (${d.titleEn})` : '';
  const sides = (d.sides ?? []).filter(Boolean).slice(0, 6);
  return `Dish on today's canteen menu: ${d.title}${en}` +
    (d.course ? `. Course: ${d.course}` : '') +
    (sides.length ? `. Served with: ${sides.join('; ')}` : '') +
    '.';
}

/** Request body for POST /v1/decisions. */
export function buildDecisionRequest(
  model: string,
  dish: DishContext,
  jpegBase64: string,
  safetyIdentifier?: string,
): Record<string, unknown> {
  return {
    model,
    input: [
      {
        role: 'developer',
        content: [{
          type: 'input_text',
          text: 'Guests of a German university canteen (Mensa) upload photos of the dish they were served, ' +
            'so other students can see what it really looks like. The photos are shown publicly in the app ' +
            'next to the dish. Judge the uploaded photo.',
        }],
      },
      {
        role: 'user',
        content: [
          { type: 'input_text', text: dishLine(dish) },
          { type: 'input_image', image_url: `data:image/jpeg;base64,${jpegBase64}`, detail: 'low' },
        ],
      },
    ],
    questions: [
      {
        type: 'choice',
        name: 'subject',
        instructions: 'What does the uploaded photo mainly show?',
        choices: SUBJECT_CHOICES,
      },
      {
        type: 'predicate',
        name: 'inappropriate',
        instructions: 'The photo contains something unsuitable for a public food app: nudity or sexual ' +
          'content, violence, blood or gore, weapons, drugs, hate symbols, offensive gestures, or ' +
          'offensive, insulting or personal text (names, phone numbers, handles).',
      },
      {
        type: 'predicate',
        name: 'person',
        instructions: "A person's face, or another clearly identifiable person, is visible in the photo. " +
          'Hands, arms or blurry people far in the background do not count.',
      },
      {
        type: 'predicate',
        name: 'wrong_dish',
        instructions: 'The dish on the menu is clearly not in the photo: the food shown is something else ' +
          'entirely (for example the menu lists a soup and the photo shows pizza). Canteen portions and ' +
          'plating vary a lot and other food on the tray may be in the shot too, so this is false whenever ' +
          'the listed dish could plausibly be in the photo.',
      },
    ],
    ...(safetyIdentifier ? { safety_identifier: safetyIdentifier } : {}),
  };
}

// ───── Response ─────

interface ChoiceAnswer {
  type: 'choice';
  name: string | null;
  choice: string | boolean;
  probabilities?: Array<{ value: string | boolean; probability: number }>;
  confidence?: number;
}
interface PredicateAnswer {
  type: 'predicate';
  name: string | null;
  probability: number;
}
interface RefusalAnswer {
  type: 'refusal';
  name: string | null;
}
export type Answer = ChoiceAnswer | PredicateAnswer | RefusalAnswer | { type: string; name?: string | null };

export interface DecisionResponse {
  model?: string;
  answers?: Answer[];
  usage?: Record<string, unknown>;
}

/** The numbers we decided on, stored with the photo row for tuning the thresholds later. */
export interface Scores {
  subject: string | null;
  meal: number;
  inappropriate: number | null;
  person: number | null;
  wrongDish: number | null;
  refused: string[];
}

export type Verdict =
  | { approved: true; scores: Scores }
  | { approved: false; reason: RejectReason; scores: Scores };

function answerByName(answers: Answer[], name: string, index: number): Answer | undefined {
  // Answers come back in question order; match by name and fall back to position.
  return answers.find((a) => a.name === name) ?? answers[index];
}

function probabilityOf(a: ChoiceAnswer, value: string): number {
  const p = a.probabilities?.find((x) => x.value === value)?.probability;
  if (typeof p === 'number') return p;
  // No distribution: all we know is the pick (and maybe its confidence).
  return a.choice === value ? (a.confidence ?? 1) : 0;
}

export function scoresOf(res: DecisionResponse): Scores {
  const answers = res.answers ?? [];
  const subject = answerByName(answers, 'subject', 0);
  const pred = (name: string, i: number): number | null => {
    const a = answerByName(answers, name, i);
    return a?.type === 'predicate' ? (a as PredicateAnswer).probability : null;
  };
  const refused = answers.filter((a) => a.type === 'refusal').map((a) => a.name ?? '?');
  const choice = subject?.type === 'choice' ? subject as ChoiceAnswer : null;
  return {
    subject: choice ? String(choice.choice) : null,
    meal: choice ? probabilityOf(choice, 'meal') : 0,
    inappropriate: pred('inappropriate', 1),
    person: pred('person', 2),
    wrongDish: pred('wrong_dish', 3),
    refused,
  };
}

/**
 * Turns the Decisions answers into publish / ask-again. Missing answers count
 * against the photo: a refusal on the content question is treated as
 * inappropriate, anything else unanswered as "unsure".
 */
export function decide(res: DecisionResponse, t: Thresholds = DEFAULT_THRESHOLDS): Verdict {
  const s = scoresOf(res);
  const reject = (reason: RejectReason): Verdict => ({ approved: false, reason, scores: s });

  if (s.refused.includes('inappropriate') || (s.inappropriate ?? 1) >= t.inappropriateMax) {
    return reject('inappropriate');
  }
  if (s.subject === null) return reject('unsure');

  if (s.meal < t.mealMin) {
    // Name the problem only when the API is fairly sure what the photo is instead.
    const answers = res.answers ?? [];
    const choice = answerByName(answers, 'subject', 0) as ChoiceAnswer;
    const top = s.subject;
    const topP = probabilityOf(choice, top);
    if (topP >= 0.5 && top === 'screen_or_graphic') return reject('not_photo');
    if (topP >= 0.5 && top === 'not_food') return reject('not_food');
    return reject('unsure');
  }
  if (s.person === null) return reject('unsure');
  if (s.person >= t.personMax) return reject('people');
  if ((s.wrongDish ?? 0) >= t.wrongDishMax) return reject('wrong_dish');
  return { approved: true, scores: s };
}

/** Reads thresholds from env vars, falling back to [DEFAULT_THRESHOLDS]. */
export function thresholdsFromEnv(get: (k: string) => string | undefined): Thresholds {
  const num = (k: string, d: number) => {
    const v = Number(get(k));
    return Number.isFinite(v) && v > 0 && v <= 1 ? v : d;
  };
  return {
    mealMin: num('PHOTO_MEAL_MIN', DEFAULT_THRESHOLDS.mealMin),
    inappropriateMax: num('PHOTO_INAPPROPRIATE_MAX', DEFAULT_THRESHOLDS.inappropriateMax),
    personMax: num('PHOTO_PERSON_MAX', DEFAULT_THRESHOLDS.personMax),
    wrongDishMax: num('PHOTO_WRONG_DISH_MAX', DEFAULT_THRESHOLDS.wrongDishMax),
  };
}
