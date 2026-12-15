import assert from "node:assert/strict";
import { test } from "node:test";
import { exportUrl, linksFromRows, readFile } from "../src/lib/cx/insights/kb-import";
import { canReview, REVIEW_VERDICTS } from "../src/lib/cx/inbox/reviews";

test("linksFromRows: every link in the sheet, named by a title column, de-duplicated", () => {
  const rows = [
    ["Title", "Link", "Category"],
    ["Fee structure", "https://docs.google.com/document/d/abc123/edit", "Admissions"],
    ["Hostel rules", "see https://paruluniversity.ac.in/hostel.", "Campus"],
    ["Dup", "https://docs.google.com/document/d/abc123/edit", ""],
  ];
  assert.deepEqual(linksFromRows(rows), [
    { url: "https://docs.google.com/document/d/abc123/edit", title: "Fee structure", category: "Admissions" },
    { url: "https://paruluniversity.ac.in/hostel", title: "Hostel rules", category: "Campus" },
  ]);
  assert.equal(linksFromRows([["https://a.example/x"], ["https://b.example/y"]]).length, 2); // no header row
});

test("exportUrl: Google documents are read through their export links", () => {
  assert.deepEqual(exportUrl("https://docs.google.com/document/d/AbC-1/edit?usp=sharing"), { url: "https://docs.google.com/document/d/AbC-1/export?format=txt", kind: "text" });
  assert.deepEqual(exportUrl("https://docs.google.com/spreadsheets/d/S1/edit#gid=42"), { url: "https://docs.google.com/spreadsheets/d/S1/export?format=csv&gid=42", kind: "csv" });
  assert.deepEqual(exportUrl("https://docs.google.com/presentation/d/P1/edit"), { url: "https://docs.google.com/presentation/d/P1/export/txt", kind: "text" });
  assert.deepEqual(exportUrl("https://drive.google.com/file/d/F1/view"), { url: "https://drive.google.com/uc?export=download&id=F1", kind: "auto" });
  assert.equal(exportUrl("https://paruluniversity.ac.in/fees").url, "https://paruluniversity.ac.in/fees");
});

test("readFile: text and CSV become articles; a CSV of links becomes links; PDFs are read", async () => {
  const txt = await readFile("Scholarship_policy.txt", Buffer.from("Scholarships are given on merit.\n\nApply by June."));
  assert.equal(txt.docs[0].title, "Scholarship policy");
  const links = await readFile("docs.csv", Buffer.from("title,link\nFees,https://docs.google.com/document/d/x/edit\n"));
  assert.equal(links.links[0].url, "https://docs.google.com/document/d/x/edit");
  const table = await readFile("faq.csv", Buffer.from("question,answer\nHostel?,Yes\n"));
  assert.match(table.docs[0].text, /Hostel\? \| Yes/);
  const pdf = `%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 400 144]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj\n4 0 obj<</Length 66>>stream\nBT /F1 18 Tf 20 72 Td (Admissions open for the 2027 batch) Tj ET\nendstream endobj\n5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF`;
  const p = await readFile("Admissions.pdf", Buffer.from(pdf));
  assert.match(p.docs[0].text, /Admissions open for the 2027 batch/);
  await assert.rejects(() => readFile("old.doc", Buffer.from("x")), /old Office format/);
});

test("ticket reviews: only the Super Admin and admins review; four verdicts", () => {
  assert.equal(canReview("owner"), true);
  assert.equal(canReview("admin"), true);
  assert.equal(canReview("agent"), false);
  assert.equal(canReview("supervisor"), false);
  assert.deepEqual(REVIEW_VERDICTS.map((v) => v.id), ["excellent", "good", "needs_improvement", "poor"]);
});
