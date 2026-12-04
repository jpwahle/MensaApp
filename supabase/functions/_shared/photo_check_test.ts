// deno test supabase/functions/_shared/photo_check_test.ts
import { assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { buildDecisionRequest, decide, DecisionResponse, thresholdsFromEnv } from './photo_check.ts';

function response(opts: {
  subject?: Record<string, number>;
  inappropriate?: number | 'refusal';
  person?: number;
  wrongDish?: number;
}): DecisionResponse {
  const subject = opts.subject ?? { meal: 0.95, not_food: 0.03, screen_or_graphic: 0.01, other: 0.01 };
  const top = Object.entries(subject).sort((a, b) => b[1] - a[1])[0];
  return {
    model: 'gpt-6-luna',
    answers: [
      {
        type: 'choice',
        name: 'subject',
        choice: top[0],
        probabilities: Object.entries(subject).map(([value, probability]) => ({ value, probability })),
        confidence: top[1],
      },
      opts.inappropriate === 'refusal'
        ? { type: 'refusal', name: 'inappropriate' }
        : { type: 'predicate', name: 'inappropriate', probability: opts.inappropriate ?? 0.01 },
      { type: 'predicate', name: 'person', probability: opts.person ?? 0.02 },
      { type: 'predicate', name: 'wrong_dish', probability: opts.wrongDish ?? 0.05 },
    ],
  };
}

const reasonOf = (r: DecisionResponse) => {
  const v = decide(r);
  return v.approved ? 'approved' : v.reason;
};

Deno.test('a confident meal photo is approved', () => {
  assertEquals(reasonOf(response({})), 'approved');
});

Deno.test('inappropriate content wins over everything, refusals included', () => {
  assertEquals(reasonOf(response({ inappropriate: 0.35 })), 'inappropriate');
  assertEquals(reasonOf(response({ inappropriate: 'refusal' })), 'inappropriate');
});

Deno.test('a meal below the threshold asks for a new photo', () => {
  assertEquals(reasonOf(response({ subject: { meal: 0.6, not_food: 0.2, screen_or_graphic: 0.1, other: 0.1 } })), 'unsure');
});

Deno.test('clearly something else is named as such', () => {
  assertEquals(reasonOf(response({ subject: { meal: 0.05, not_food: 0.9, screen_or_graphic: 0.03, other: 0.02 } })), 'not_food');
  assertEquals(reasonOf(response({ subject: { meal: 0.1, not_food: 0.1, screen_or_graphic: 0.75, other: 0.05 } })), 'not_photo');
  // Leaning "not food" but not sure of it: still just "try again".
  assertEquals(reasonOf(response({ subject: { meal: 0.3, not_food: 0.4, screen_or_graphic: 0.1, other: 0.2 } })), 'unsure');
});

Deno.test('faces and clearly different dishes are rejected', () => {
  assertEquals(reasonOf(response({ person: 0.8 })), 'people');
  assertEquals(reasonOf(response({ wrongDish: 0.9 })), 'wrong_dish');
  // A plausible but uncertain mismatch is fine: canteen plating varies.
  assertEquals(reasonOf(response({ wrongDish: 0.6 })), 'approved');
});

Deno.test('missing or empty answers never approve', () => {
  assertEquals(reasonOf({ answers: [] }), 'inappropriate');
  assertEquals(reasonOf({}), 'inappropriate');
  const noPerson = response({});
  noPerson.answers![2] = { type: 'refusal', name: 'person' };
  assertEquals(reasonOf(noPerson), 'unsure');
});

Deno.test('a choice without a probability list falls back to its confidence', () => {
  const r: DecisionResponse = {
    answers: [
      { type: 'choice', name: 'subject', choice: 'meal', confidence: 0.9 },
      { type: 'predicate', name: 'inappropriate', probability: 0 },
      { type: 'predicate', name: 'person', probability: 0 },
      { type: 'predicate', name: 'wrong_dish', probability: 0 },
    ],
  };
  assertEquals(reasonOf(r), 'approved');
});

Deno.test('request carries the dish, the image and four questions', () => {
  const body = buildDecisionRequest('gpt-6-luna', {
    title: 'Hähnchencurry',
    titleEn: 'Chicken curry',
    course: 'main',
    sides: ['Basmatireis'],
  }, 'AAAA', 'abc') as any;
  assertEquals(body.model, 'gpt-6-luna');
  assertEquals(body.safety_identifier, 'abc');
  assertEquals(body.questions.map((q: any) => q.name), ['subject', 'inappropriate', 'person', 'wrong_dish']);
  const user = body.input.find((m: any) => m.role === 'user');
  assertEquals(user.content[0].text, "Dish on today's canteen menu: Hähnchencurry (Chicken curry). Course: main. Served with: Basmatireis.");
  assertEquals(user.content[1].image_url, 'data:image/jpeg;base64,AAAA');
});

Deno.test('thresholds come from env, ignoring junk', () => {
  const t = thresholdsFromEnv((k) => ({ PHOTO_MEAL_MIN: '0.9', PHOTO_PERSON_MAX: 'abc' } as Record<string, string>)[k]);
  assertEquals(t.mealMin, 0.9);
  assertEquals(t.personMax, 0.5);
});
