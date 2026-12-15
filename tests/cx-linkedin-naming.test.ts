import assert from "node:assert/strict";
import { test } from "node:test";
import { cleanName, postUrnOf, profileOf } from "../src/lib/cx/inbox/linkedin-naming";

test("reading a LinkedIn post page: post id, profile link and the author's name", () => {
  assert.equal(postUrnOf("https://www.linkedin.com/feed/update/urn:li:share:7401234567890123456/#ns=urn"), "urn:li:share:7401234567890123456");
  assert.equal(postUrnOf("https://www.linkedin.com/feed/update/urn%3Ali%3Aactivity%3A7401/"), "urn:li:activity:7401");
  assert.equal(postUrnOf("https://www.linkedin.com/in/someone/"), null);
  assert.equal(profileOf("https://in.linkedin.com/in/asha-patel-123?miniProfileUrn=x"), "https://www.linkedin.com/in/asha-patel-123/");
  assert.equal(profileOf("https://www.linkedin.com/company/parul-university/"), "");
  assert.equal(cleanName("Asha Patel\n• 2nd\nStudent at PU"), "Asha Patel");
  assert.equal(cleanName("Ravi Kumar • 1st"), "Ravi Kumar");
  assert.equal(cleanName("  Dr.  Meena   Shah Verified "), "Dr. Meena Shah");
});
