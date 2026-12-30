import assert from "node:assert/strict";
import { test } from "node:test";

const ID = "123456789012-abcdefghijklmnop.apps.googleusercontent.com";
const SECRET = "GOCSPX-aBcDeFgHiJkLmNoPqRsTuVwX";

test("the OAuth client survives how the value was pasted into the server's environment", async () => {
  const { cleanEnvValue, googleClient } = await import("../src/lib/google/credentials");

  assert.equal(cleanEnvValue(`"${SECRET}"`), SECRET, "quotes a .env file keeps are not part of the secret");
  assert.equal(cleanEnvValue(`'${SECRET}'`), SECRET);
  assert.equal(cleanEnvValue(`${SECRET}\r`), SECRET, "a Windows line ending is the classic invisible cause");
  assert.equal(cleanEnvValue(`  ${SECRET}  `), SECRET);
  assert.equal(cleanEnvValue(`"  ${SECRET}  "`), SECRET);
  assert.equal(cleanEnvValue(undefined), "");
  assert.equal(cleanEnvValue(""), "");
  // A real secret is never touched, and a lone quote is not a pair.
  assert.equal(cleanEnvValue(SECRET), SECRET);
  assert.equal(cleanEnvValue(`"${SECRET}`), `"${SECRET}`);

  const env = { GOOGLE_CLIENT_ID: `"${ID}"\n`, GOOGLE_CLIENT_SECRET: ` ${SECRET} ` };
  assert.deepEqual(googleClient(env), { id: ID, secret: SECRET });
});

test("a refused token exchange says which server setting is wrong, not that the person did something wrong", async () => {
  const { googleAuthProblem } = await import("../src/lib/google/credentials");
  const redirect = "https://nervesignal.example/api/integrations/google/callback";

  // Exactly what Google answered on the live instance.
  const bad = googleAuthProblem({ error: "invalid_client", error_description: "The provided client secret is invalid." });
  assert.match(bad, /GOOGLE_CLIENT_SECRET/);
  assert.match(bad, /Google said: The provided client secret is invalid\./);
  assert.doesNotMatch(bad, /invalid\.\./, "Google's full stop and ours were doubling up");

  const uri = googleAuthProblem({ error: "redirect_uri_mismatch" }, redirect);
  assert.ok(uri.includes(redirect), "the address to authorise is named, so it can be copied");

  const grant = googleAuthProblem({ error: "invalid_grant", error_description: "Bad Request" });
  assert.match(grant, /again/);

  // Anything unrecognised still reports Google's own words, once.
  assert.equal(googleAuthProblem({ error: "boom", error_description: "Something went wrong." }), "Google did not accept the sign-in: Something went wrong.");
  assert.equal(googleAuthProblem({}), "Google did not accept the sign-in (unknown error).");
});

test("a value pasted twice is spotted, and never quietly repaired", async () => {
  const { cleanEnvValue, googleClient, isDoubled } = await import("../src/lib/google/credentials");
  assert.equal(isDoubled(SECRET + SECRET), true);
  assert.equal(isDoubled(SECRET), false);
  assert.equal(isDoubled(""), false);
  assert.equal(isDoubled("abcdabcd"), true);
  assert.equal(isDoubled("abc"), false, "an odd length cannot be two copies");
  assert.equal(isDoubled("abab"), false, "too short to call: a four-character value is not evidence of a double paste");
  // Reading it gives back exactly what is there: the server does not guess at half a credential.
  assert.equal(cleanEnvValue(SECRET + SECRET), SECRET + SECRET);
  assert.equal(googleClient({ GOOGLE_CLIENT_SECRET: SECRET + SECRET }).secret, SECRET + SECRET);
});

test("the client notes rule out the invisible causes without printing the secret", async () => {
  const { googleClientNotes } = await import("../src/lib/google/credentials");

  const clean = googleClientNotes({ GOOGLE_CLIENT_ID: ID, GOOGLE_CLIENT_SECRET: SECRET });
  assert.equal(clean.filter((n) => /quotes, spaces/.test(n)).length, 0);
  assert.ok(clean.some((n) => n.includes(`${SECRET.length} characters`)), "the length catches a truncated paste");
  assert.ok(clean.some((n) => n.includes(`****${SECRET.slice(-4)}`)), "the last four match what the Google console shows");
  assert.ok(!clean.some((n) => n.includes(SECRET)), "the secret itself is never shown");
  assert.ok(!clean.some((n) => n.includes(SECRET.slice(0, 12))), "nor any usable part of it");

  const quoted = googleClientNotes({ GOOGLE_CLIENT_ID: ID, GOOGLE_CLIENT_SECRET: `"${SECRET}"` });
  assert.ok(quoted.some((n) => n.startsWith("GOOGLE_CLIENT_SECRET has quotes")));

  const missing = googleClientNotes({});
  assert.deepEqual(missing, ["GOOGLE_CLIENT_ID is not set on the server.", "GOOGLE_CLIENT_SECRET is not set on the server."]);

  // The live failure on PU: 70 characters ending in the right four, because the secret was pasted twice.
  const twice = googleClientNotes({ GOOGLE_CLIENT_ID: ID, GOOGLE_CLIENT_SECRET: SECRET + SECRET });
  assert.ok(twice.some((n) => n.includes("twice over")), "a doubled secret is named, not quietly halved");
  assert.ok(twice.some((n) => n.includes(`${SECRET.length * 2} characters, ending ****${SECRET.slice(-4)}`)), "the length is what gives it away; the last four still look right");

  const wrong = googleClientNotes({ GOOGLE_CLIENT_ID: "my-app", GOOGLE_CLIENT_SECRET: "abc123" });
  assert.ok(wrong.some((n) => n.includes(".apps.googleusercontent.com")));
  assert.ok(wrong.some((n) => n.includes("GOCSPX-")));
});
