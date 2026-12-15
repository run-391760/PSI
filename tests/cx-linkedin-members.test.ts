import assert from "node:assert/strict";
import { test } from "node:test";
import { personIdentity } from "../src/lib/cx/inbox/linkedin-members";

test("a LinkedIn member profile becomes a name, username and photo", () => {
  const p = {
    localizedFirstName: "Asha", localizedLastName: "Patel", vanityName: "ashapatel",
    profilePicture: { "displayImage~": { elements: [{ identifiers: [{ identifier: "https://media.licdn.com/small.jpg" }] }, { identifiers: [{ identifier: "https://media.licdn.com/large.jpg" }] }] } },
  };
  assert.deepEqual(personIdentity("urn:li:person:abc", p), { urn: "urn:li:person:abc", name: "Asha Patel", username: "ashapatel", photo: "https://media.licdn.com/large.jpg" });
  assert.deepEqual(personIdentity("urn:li:person:x", { firstName: { localized: { en_US: "Ravi" } }, lastName: { localized: { en_US: "K" } } }), { urn: "urn:li:person:x", name: "Ravi K", username: "", photo: "" });
  assert.equal(personIdentity("urn:li:person:y", { status: 403, message: "Not enough permissions" }), null);
  assert.equal(personIdentity("urn:li:person:z", null), null);
});
