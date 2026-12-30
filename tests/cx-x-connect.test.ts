import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { test } from "node:test";

/**
 * "Connect with X": the account authorizes once and access renews itself, because an X user access token
 * lives about two hours. These cover the parts that fail silently if they are wrong — a missing
 * offline.access, a spent refresh token, and an API Key pasted where the OAuth Client ID belongs.
 */

test("the scopes asked for cover replying, liking and staying connected", async () => {
  const { X_SCOPES, xScopeString, missingScopes, OFFLINE_SCOPE } = await import("../src/lib/cx/x/model");

  // tweet.write is what the audit's 401 was missing; offline.access is what keeps it alive past two hours.
  for (const need of ["tweet.read", "tweet.write", "users.read", "like.write", "media.write", "offline.access"]) {
    assert.ok((X_SCOPES as readonly string[]).includes(need), `${need} must be requested`);
  }
  assert.equal(xScopeString(), X_SCOPES.join(" "), "X wants them space-separated");

  // X returns what it granted, in its own order, and may grant less than was asked for.
  assert.deepEqual(missingScopes(X_SCOPES.join(" ")), [], "a full grant leaves nothing missing");
  assert.deepEqual(missingScopes("users.read tweet.read"), ["tweet.write", "like.write", "media.write", OFFLINE_SCOPE]);
  assert.deepEqual(missingScopes(null), [...X_SCOPES], "no scope line means nothing was granted");
  assert.deepEqual(missingScopes("  tweet.read   users.read  "), missingScopes("tweet.read users.read"), "extra spacing is X's, not a missing scope");
});

test("a scope X withholds costs one action, not the whole connection", async () => {
  const { missingRequiredScopes, xScopeLimits, xScopeRefusal } = await import("../src/lib/cx/x/model");

  // X refused media.write on a real connect: replying still works, so the authorization must be kept.
  const granted = "tweet.read tweet.write users.read like.write offline.access";
  assert.deepEqual(missingRequiredScopes(granted), [], "replying needs none of the optional scopes");
  const limits = xScopeLimits(granted);
  assert.equal(limits.length, 1);
  assert.match(limits[0], /media\.write/);
  assert.match(limits[0], /Replying and liking from a ticket are unaffected/, "says what still works");

  assert.deepEqual(xScopeLimits("tweet.read tweet.write users.read offline.access").length, 2, "like.write counts too");
  assert.deepEqual(xScopeLimits(null).length, 2, "nothing granted means both are named");

  // Without tweet.write the connection cannot do its job, so it is refused — and the reason names OAuth 2.0.
  assert.deepEqual(missingRequiredScopes("tweet.read users.read offline.access"), ["tweet.write"]);
  const why = xScopeRefusal(["tweet.write"]);
  assert.match(why, /tweet\.write/);
  assert.match(why, /OAuth 2\.0 scopes/, "the Read-and-write radio is OAuth 1.0a and misleads on newer apps");
});

test("the state tells an X authorization from the Google ones sharing the same table", async () => {
  const { parseXState, xStateProvider } = await import("../src/lib/cx/x/model");

  assert.deepEqual(parseXState(xStateProvider("brand-1")), { projectId: "brand-1" });
  assert.equal(parseXState("cx:youtube:brand-1"), null, "a Google brand connection is not an X one");
  assert.equal(parseXState("google"), null);
  assert.equal(parseXState(null), null);
  assert.equal(parseXState("cx-x:"), null, "a prefix with no brand is not a brand");
});

test("X's refusals name the setting to change, and tell the two kinds of X credential apart", async () => {
  const { xAuthProblem, xRefreshProblem } = await import("../src/lib/cx/x/model");
  const callback = "https://nervesignal.example/api/cx/x/callback";

  // The mix-up this flow exists to catch: the API Key and Secret authenticate the app, not the account.
  const client = xAuthProblem({ error: "invalid_client" });
  assert.match(client, /X_CLIENT_ID and X_CLIENT_SECRET/);
  assert.match(client, /not the API Key and Secret/);

  const req = xAuthProblem({ error: "invalid_request" }, callback);
  assert.ok(req.includes(callback), "the exact callback to register is named, so it can be copied");

  const grant = xAuthProblem({ error: "invalid_grant", error_description: "Value passed for the authorization code was invalid." });
  assert.match(grant, /single-use/);
  assert.match(grant, /X says: Value passed for the authorization code was invalid\./);
  assert.doesNotMatch(grant, /invalid\.\./, "X's full stop and ours must not double up");

  const denied = xAuthProblem({ error: "access_denied" });
  assert.match(denied, /Authorize app/);

  // An unknown error still has to be actionable rather than "something went wrong".
  assert.match(xAuthProblem({}), /User authentication settings/);

  // Renewal fails for different reasons than the first authorization, and says so.
  assert.match(xRefreshProblem({ error: "invalid_grant" }), /revoked the app|already spent/);
  assert.match(xRefreshProblem({ error: "invalid_grant" }), /Connect with X again/);
  assert.match(xRefreshProblem({ error: "invalid_client" }), /X_CLIENT_ID/);
});

test("the server's X credentials are read the way they were pasted, and a doubled paste is named", async () => {
  const { xClient, xOauthConfigured, xClientNotes, xRedirectUri } = await import("../src/lib/cx/x/connect");
  const ID = "QkhDSGdJMlZZVFJ3TTFkSVVIcHc6MTpjaQ";
  const SECRET = "Yw3h1JTeoQ2vVuMjK8sD9pLbN4rXfA6cZgE0tHyUiOqWlSmBdR";

  assert.deepEqual(xClient({ X_CLIENT_ID: `"${ID}"\n`, X_CLIENT_SECRET: ` ${SECRET} ` }), { id: ID, secret: SECRET });
  assert.equal(xOauthConfigured({ X_CLIENT_ID: ID }), true, "PKCE alone is enough for a public client");
  assert.equal(xOauthConfigured({ X_CLIENT_SECRET: SECRET }), false, "a secret without a client id is nothing");

  // The exact failure that cost an afternoon on the Google client, reported rather than silently halved.
  const doubled = xClientNotes({ X_CLIENT_ID: ID, X_CLIENT_SECRET: SECRET + SECRET });
  assert.ok(doubled.some((n) => /twice over/.test(n)), doubled.join(" | "));
  // And the X-specific mix-up: an API Key is 25 characters, the OAuth Client ID is longer.
  const apiKey = xClientNotes({ X_CLIENT_ID: "aBcDeFgHiJkLmNoPqRsTuVwXy", X_CLIENT_SECRET: SECRET });
  assert.ok(apiKey.some((n) => /API Key/.test(n)), apiKey.join(" | "));
  assert.deepEqual(xClientNotes({ X_CLIENT_ID: ID, X_CLIENT_SECRET: SECRET }), [], "a correct pair is reported as nothing");

  // The callback the app must list, which the dialog shows for copying.
  assert.equal(xRedirectUri("https://nervesignal.example"), `${process.env.APP_ORIGIN?.replace(/\/$/, "") ?? "https://nervesignal.example"}/api/cx/x/callback`);
});

test("the PKCE challenge is the S256 of the verifier X will be given back", async () => {
  // Mirrors startXConnect: X's OAuth 2.0 is PKCE-only, and a challenge computed any other way fails at
  // the token exchange with a bare "invalid_request".
  const verifier = randomBytes(48).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  assert.ok(verifier.length >= 43 && verifier.length <= 128, "RFC 7636 bounds");
  assert.doesNotMatch(challenge, /[+/=]/, "base64url, not base64: X rejects padding and plus signs");
  assert.equal(createHash("sha256").update(verifier).digest("base64url"), challenge, "the same verifier always gives the same challenge");
});

test("the self-renewing connection is what replies go out with, and a pasted token stays as the fallback", async () => {
  const { randomUUID } = await import("node:crypto");
  const { query } = await import("../src/lib/db");
  const { encryptSecret } = await import("../src/lib/secrets");
  const { credsFor, connections } = await import("../src/lib/cx/publishing/data");
  const { xLink, disconnectBrandX } = await import("../src/lib/cx/x/connect");

  const tag = randomUUID().slice(0, 8);
  const owner = randomUUID();
  await query("INSERT INTO users(id,email,name,password_hash) VALUES($1,$2,'owner','x')", [owner, `x-${tag}@p.test`]);
  const pid = randomUUID();
  await query("INSERT INTO projects(id,owner_id,name,domain) VALUES($1,$2,'X connect test',$3)", [pid, owner, `x-${tag}.test`]);
  const savedClient = process.env.X_CLIENT_ID;
  try {
    // A token someone pasted into Publishing → Channels & roles, as the audit found it.
    await query("INSERT INTO cx_pub_accounts(project_id,kind,external_id,label,token_enc) VALUES($1,'x','111','@pasted',$2)", [pid, encryptSecret("pasted-token")]);
    assert.equal((await credsFor(pid, "x"))?.token, "pasted-token", "with nothing connected, the pasted token is still honoured");

    // The account then authorizes itself: a live access token with time left on it.
    await query(
      `INSERT INTO cx_x_links(project_id,account_id,username,account_name,scopes,refresh_token_enc,access_token_enc,access_expires_at,connected_by)
       VALUES($1,'222','parul_university','Parul University','tweet.write offline.access',$2,$3,now() + interval '1 hour',$4)`,
      [pid, encryptSecret("refresh-1"), encryptSecret("live-token"), owner],
    );
    const c = await credsFor(pid, "x");
    assert.equal(c?.token, "live-token", "the connection wins: a pasted X token is stale within two hours");
    assert.equal(c?.externalId, "222", "and replies go out as the account that authorized");
    assert.equal(c?.appOnly, undefined, "a user token is not app-only, so publishing is allowed");

    const x = (await connections(pid)).find((k) => k.kind === "x")!;
    assert.equal(x.connected, true);
    assert.equal(x.account, "@parul_university", "Publishing names the account, not a raw id");
    assert.equal(x.oauth, true, "so the token box is replaced by what is actually in use");

    // X revokes it (or the refresh token was spent). With no client configured, renewal cannot even be tried.
    delete process.env.X_CLIENT_ID;
    await query("UPDATE cx_x_links SET access_expires_at=now() - interval '1 minute' WHERE project_id=$1", [pid]);
    assert.equal((await credsFor(pid, "x"))?.token, "pasted-token", "a broken connection falls back rather than stopping the team");
    const hurt = await xLink(pid);
    assert.match(hurt!.last_error ?? "", /X_CLIENT_ID/, "and the connection's own banner says why it needs attention");
    const broken = (await connections(pid)).find((k) => k.kind === "x")!;
    assert.equal(broken.connected, false);
    assert.ok(broken.reason, "Publishing shows X's reason too");

    // The profile card in Omni-Channel Setup belongs to the connection; a hand-made one does not.
    await query("INSERT INTO cx_channels(id,project_id,kind,name,config) VALUES($1,$2,'x','Made by hand','{\"accountId\":\"999\"}'::jsonb)", [randomUUID(), pid]);
    await query("INSERT INTO cx_channels(id,project_id,kind,name,config) VALUES($1,$2,'x','Parul University','{\"accountId\":\"222\",\"via\":\"x-oauth\"}'::jsonb)", [randomUUID(), pid]);
    await disconnectBrandX(pid);
    const left = await query<{ name: string }>("SELECT name FROM cx_channels WHERE project_id=$1 AND kind='x'", [pid]);
    assert.deepEqual(left.map((r) => r.name), ["Made by hand"], "disconnecting removes its own card and leaves anything else alone");
    assert.equal(await xLink(pid), null);
    assert.equal((await credsFor(pid, "x"))?.token, "pasted-token", "and the pasted token is untouched by disconnecting");
  } finally {
    if (savedClient === undefined) delete process.env.X_CLIENT_ID;
    else process.env.X_CLIENT_ID = savedClient;
    await query("DELETE FROM projects WHERE id=$1", [pid]);
    await query("DELETE FROM users WHERE id=$1", [owner]);
  }
});

test("replying to an X ticket posts to X, and an over-long reply is kept rather than cut in half", async () => {
  const { randomUUID } = await import("node:crypto");
  const { query } = await import("../src/lib/db");
  const { postReply } = await import("../src/lib/cx/inbox/dispatch");
  const { ticketTarget, X_LIMIT } = await import("../src/lib/cx/engage");

  const tag = randomUUID().slice(0, 8);
  const owner = randomUUID();
  await query("INSERT INTO users(id,email,name,password_hash) VALUES($1,$2,'Asha','x')", [owner, `xr-${tag}@p.test`]);
  const pid = randomUUID();
  await query("INSERT INTO projects(id,owner_id,name,domain) VALUES($1,$2,'X reply test',$3)", [pid, owner, `xr-${tag}.test`]);
  try {
    const tid = randomUUID();
    await query("INSERT INTO cx_tickets(id,project_id,number,subject,status,channel_kind) VALUES($1,$2,1,'Fees query','open','x')", [tid, pid]);
    await query(
      "INSERT INTO cx_mentions(id,project_id,source,external_id,author_handle,body,url,published_at,ticket_id) VALUES($1,$2,'x','1800000000000000001','@student','Hostel fees?','https://x.com/x/status/1800000000000000001',now(),$3)",
      [randomUUID(), pid, tid],
    );

    // The post the reply threads onto is the mention the ticket was made from.
    assert.deepEqual(await ticketTarget(pid, tid), { network: "x", id: "1800000000000000001" });

    // Too long for X: kept on the ticket and reported, never silently truncated and called sent.
    const long = "a".repeat(X_LIMIT + 40);
    const over = await postReply(pid, tid, { id: owner, name: "Asha" }, { body: long });
    assert.equal(over.delivery, "stored", "an over-long reply is not posted");
    assert.match(over.note ?? "", /shorten it by 40/, over.note ?? "");
    const [kept] = await query<{ body: string }>("SELECT body FROM cx_messages WHERE ticket_id=$1 AND direction='out' ORDER BY created_at DESC LIMIT 1", [tid]);
    assert.equal(kept.body.length, long.length, "the agent's text is kept whole, not cut to 280");

    // In range, with nothing connected: X's own reason reaches the agent and the reply still isn't lost.
    const short = await postReply(pid, tid, { id: owner, name: "Asha" }, { body: "We have replied by DM." });
    assert.equal(short.delivery, "failed", "not 'sent': nothing is connected to post with");
    assert.match(short.note ?? "", /Connect with X|Omni-Channel Setup/, short.note ?? "");
    const [stored] = await query<{ body: string; delivery: string }>("SELECT body, delivery FROM cx_messages WHERE ticket_id=$1 AND direction='out' ORDER BY created_at DESC LIMIT 1", [tid]);
    assert.equal(stored.body, "We have replied by DM.");
    assert.equal(stored.delivery, "failed", "and it is visible on the ticket as not sent, so somebody can act");
  } finally {
    await query("DELETE FROM projects WHERE id=$1", [pid]);
    await query("DELETE FROM users WHERE id=$1", [owner]);
  }
});
