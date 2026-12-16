import assert from "node:assert/strict";
import { test } from "node:test";
import { friendlyFetchError } from "../src/lib/cx/listening/sources";
import { errorDetail } from "../src/lib/cx/listening/connectors";

test("fetch errors read cleanly: no HTML, plain reason per status", () => {
  const raw = `PU Risk: HTTP 429: <html><head><meta http-equiv="content-type" content="text/html; charset=utf-8"/><title>Sorry...</title><style> body { font-family: verdana`;
  const s = friendlyFetchError(raw);
  assert.ok(s.startsWith("PU Risk: the platform is limiting requests"));
  assert.ok(!/[<>]|html|verdana/i.test(s));
  assert.match(friendlyFetchError("Brand: HTTP 403"), /^Brand: access was refused/);
  assert.match(friendlyFetchError("Brand: HTTP 502: bad gateway"), /temporary problem/);
  assert.equal(friendlyFetchError("Brand: Reddit: budget reached"), "Brand: Reddit: budget reached");
  assert.equal(friendlyFetchError("x: <b>oops</b>"), "x: oops");
});

test("error bodies: HTML pages dropped, JSON messages kept", () => {
  assert.equal(errorDetail("<html><title>Sorry</title></html>"), "");
  assert.equal(errorDetail("<!DOCTYPE html><html>"), "");
  assert.equal(errorDetail(`{"error":{"message":"Invalid key"}}`), "Invalid key");
  assert.equal(errorDetail(`{"message":"Too many"}`), "Too many");
  assert.equal(errorDetail("plain   text"), "plain text");
});
