import assert from "node:assert/strict";
import { test } from "node:test";
import { detectAi, MIN_WORDS } from "../src/lib/ai-studio/detect";
import { contentChecks } from "../src/lib/ai-studio/quality";

// Uniform, cliché-laden, connector-heavy copy with repeated openers → reads as AI.
const AI_SENTENCES = [
  "The program helps students navigate the landscape of higher education.",
  "Moreover the university provides strong support for every enrolled student.",
  "Furthermore the faculty members guide learners through each academic term.",
  "Overall the institution delivers consistent outcomes for all its graduates.",
  "It is important to note the campus offers many useful facilities.",
  "The course content will delve into core concepts and proven methods.",
  "The students can unlock the full potential of their chosen discipline.",
];
const AI_TEXT = Array.from({ length: 6 }, () => AI_SENTENCES.join(" ")).join(" ");

// Varied sentence lengths, contractions, diverse vocabulary, no clichés → reads as human.
const HUMAN_TEXT = `I still remember my first week on campus. It rained. The bus was late, and I sprinted across the quad with a soggy folder of printouts that nobody ended up reading anyway. What stuck with me wasn't the orientation speech but a quiet conversation with a second-year who told me, bluntly, that the fees notice online was out of date and I should ask the office directly. She was right. The real cost worked out differently once I added the lab deposit and the one-time library charge, neither of which appeared on the glossy brochure. That small warning saved me a scramble in March. Since then I've treated every official-looking number with a healthy pinch of doubt until someone in the registrar's office confirms it on paper. My advice to anyone starting out is simple: write your questions down, ask them in person, and don't assume the website is current. People will help you if you show up with specifics rather than vague worry. The hostel warden, for instance, happily walked me through the refund rules when I asked about a single night I'd miss for a cousin's wedding. None of this is in any handbook. You learn it by talking to people who were here last year, and then you pass it along, because that's how the place actually works, year after year, long after the brochures have been reprinted. Later that autumn I joined a study group that met on Thursdays. We argued a lot. Someone always brought samosas, which honestly helped more than the whiteboard did. The point is that the genuinely useful stuff rarely arrives through official channels; it travels sideways, from one student to the next, in corridors and canteens and sprawling group chats at midnight. If I could change one thing about the whole experience, I'd ask the college to gather these scraps of hard-won, practical advice and hand them to every fresher on their very first day. Until that happens, we'll keep doing it ourselves, a little clumsily, and somehow it'll keep working well enough to get everyone through.`;

test("detector abstains on short and non-English text, never returns a percentage", () => {
  const short = detectAi("This is a very short note with only a handful of words in it.");
  assert.equal(short.label, "too_short");
  assert.equal(short.band, null);
  assert.ok(short.metrics.words < MIN_WORDS);

  const hindi = detectAi("यह एक परीक्षण वाक्य है जिसमें पर्याप्त देवनागरी पाठ है ".repeat(40));
  assert.equal(hindi.label, "not_checked");

  // No numeric probability is ever exposed on the result.
  assert.equal(JSON.stringify(short).includes("probability"), false);
});

test("detector flags uniform cliché-heavy copy as AI and varied human prose as human", () => {
  const ai = detectAi(AI_TEXT);
  assert.ok(ai.metrics.words >= MIN_WORDS, `words=${ai.metrics.words}`);
  assert.equal(ai.label, "ai");
  assert.ok(ai.reasons.length > 0);

  const human = detectAi(HUMAN_TEXT);
  assert.ok(human.metrics.words >= MIN_WORDS, `words=${human.metrics.words}`);
  assert.equal(human.label, "human");
});

test("same text is scored identically every time (deterministic)", () => {
  assert.deepEqual(detectAi(HUMAN_TEXT), detectAi(HUMAN_TEXT));
});

test("content checks flag thin content, repetition and superlatives; clean text passes", () => {
  const thin = contentChecks("Short page. Call us today.");
  assert.ok(thin.some((f) => f.id === "thin"));

  const repeated = `The admission process is simple and quick. ${"The admission process is simple and quick. ".repeat(2)}Apply online before the deadline to secure your seat.`;
  assert.ok(contentChecks(repeated).some((f) => f.id === "repetition"));

  assert.ok(contentChecks("We are the best and world-class university with unmatched faculty everywhere.").some((f) => f.id === "superlatives"));

  // A long, structured, non-repetitive draft raises no thin/repetition/superlative problems.
  const good = contentChecks(`## About the campus\n\n- Vadodara campus\n- Open 9am to 5pm\n\n${HUMAN_TEXT}`);
  assert.ok(!good.some((f) => ["thin", "repetition", "superlatives"].includes(f.id)), JSON.stringify(good.map((f) => f.id)));
});
