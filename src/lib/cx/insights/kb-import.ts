import { inflateRawSync } from "node:zlib";
import * as cheerio from "cheerio";
import Papa from "papaparse";
import { AppError } from "@/lib/domain";
import { saveArticle } from "./kb";
import { cleanText, docxText } from "./vault";

/**
 * Knowledge-base import: build articles from uploaded files and from links.
 *
 * - Files: PDF, Word (.docx), text / Markdown, HTML → one article each.
 * - A spreadsheet (.xlsx or .csv) of links → every link in it is opened and becomes an article. A column named
 *   "title" / "name" (optional) names the article, a "category" column is noted as a tag.
 * - Links: Google Docs, Sheets and Slides (export of the shared document), Google Drive files (PDF / Word),
 *   web pages (main text) and direct PDF links. Documents must be shared as "Anyone with the link"; a private
 *   one is reported, not imported.
 *
 * Links are fetched with the crawler's public-address checks (no internal network), at most MAX_LINKS per import.
 */
export const IMPORT_TYPES = ".pdf, .docx, .txt, .md, .html, .csv, .xlsx";
export const MAX_FILE_BYTES = 15 * 1024 * 1024;
export const MAX_LINKS = 60;
const MAX_ARTICLE_CHARS = 49_000;

export type ImportResult = { source: string; ok: boolean; title?: string; id?: string; error?: string };
type Doc = { title: string; text: string; source?: string };

const ext = (name: string) => name.toLowerCase().split(".").pop() ?? "";

export async function pdfText(bytes: Uint8Array): Promise<string> {
  const { extractText, getDocumentProxy } = await import("unpdf");
  const doc = await getDocumentProxy(new Uint8Array(bytes));
  const { text } = await extractText(doc, { mergePages: true });
  const out = cleanText(String(text ?? ""));
  if (out.length < 20) throw new AppError("This PDF has no text layer (it is probably scanned images). Export it with text, or paste the text instead.");
  return out;
}

function htmlText(html: string): { title: string; text: string } {
  const $ = cheerio.load(html);
  const title = $("meta[property='og:title']").attr("content") || $("title").first().text() || $("h1").first().text() || "";
  $("script,style,noscript,nav,header,footer,aside,form,iframe,svg").remove();
  const main = $("main").length ? $("main") : $("article").length ? $("article") : $("body");
  // Keep paragraph breaks: block elements become new lines.
  main.find("p,li,h1,h2,h3,h4,h5,h6,tr,br,div").each((_, el) => { $(el).append("\n"); });
  return { title: cleanText(title).slice(0, 200), text: cleanText(main.text()) };
}

/** Links found in a spreadsheet's cells, with an optional title / category from named columns (pure). */
export function linksFromRows(rows: string[][]): { url: string; title?: string; category?: string }[] {
  if (!rows.length) return [];
  const header = rows[0].map((h) => String(h ?? "").trim().toLowerCase());
  const titleCol = header.findIndex((h) => /^(title|name|article|topic)$/.test(h));
  const catCol = header.findIndex((h) => /^(category|section|department|tag)$/.test(h));
  const hasHeader = titleCol >= 0 || catCol >= 0 || header.some((h) => /^(link|url|doc|document|links)$/.test(h));
  const out: { url: string; title?: string; category?: string }[] = [];
  const seen = new Set<string>();
  for (const row of hasHeader ? rows.slice(1) : rows) {
    for (const cell of row) {
      for (const m of String(cell ?? "").matchAll(/https?:\/\/[^\s"'<>,]+/g)) {
        const url = m[0].replace(/[).;]+$/, "");
        if (seen.has(url)) continue;
        seen.add(url);
        out.push({ url, title: titleCol >= 0 ? String(row[titleCol] ?? "").trim() || undefined : undefined, category: catCol >= 0 ? String(row[catCol] ?? "").trim() || undefined : undefined });
      }
    }
  }
  return out;
}

/** Where to download a link's content from: Google documents are read through their export URLs (pure). */
export function exportUrl(url: string): { url: string; kind: "text" | "csv" | "auto" } {
  const u = new URL(url);
  const id = (re: RegExp) => re.exec(u.pathname)?.[1];
  if (u.hostname === "docs.google.com") {
    const doc = id(/\/document\/d\/([\w-]+)/);
    if (doc) return { url: `https://docs.google.com/document/d/${doc}/export?format=txt`, kind: "text" };
    const sheet = id(/\/spreadsheets\/d\/([\w-]+)/);
    if (sheet) {
      const gid = u.hash.match(/gid=(\d+)/)?.[1] ?? u.searchParams.get("gid");
      return { url: `https://docs.google.com/spreadsheets/d/${sheet}/export?format=csv${gid ? `&gid=${gid}` : ""}`, kind: "csv" };
    }
    const slides = id(/\/presentation\/d\/([\w-]+)/);
    if (slides) return { url: `https://docs.google.com/presentation/d/${slides}/export/txt`, kind: "text" };
  }
  if (u.hostname === "drive.google.com") {
    const file = id(/\/file\/d\/([\w-]+)/) ?? u.searchParams.get("id");
    if (file) return { url: `https://drive.google.com/uc?export=download&id=${file}`, kind: "auto" };
  }
  return { url, kind: "auto" };
}

const csvText = (csv: string) => {
  const rows = (Papa.parse<string[]>(csv.trim(), { skipEmptyLines: true }).data ?? []).filter((r) => r.some((c) => String(c).trim()));
  return rows.map((r) => r.map((c) => String(c).trim()).join(" | ")).join("\n");
};

/** Read one link into an article's title and text. */
export async function readLink(link: string): Promise<Doc> {
  const { fetchFollow } = await import("@/lib/crawler");
  const target = exportUrl(link);
  const { response } = await fetchFollow(target.url, { maxBytes: MAX_FILE_BYTES });
  if (response.status === 401 || response.status === 403 || response.status === 404)
    throw new AppError(response.status === 404 ? "Not found (check the link)." : "Not shared publicly: set sharing to “Anyone with the link can view”.");
  if (response.status >= 400) throw new AppError(`The page answered HTTP ${response.status}.`);
  const type = String(response.headers["content-type"] ?? "").toLowerCase();
  const body = response.body as Buffer;
  const name = decodeURIComponent(String(response.headers["content-disposition"] ?? "").match(/filename\*?=(?:UTF-8'')?"?([^";]+)/i)?.[1] ?? "");
  const fallbackTitle = name.replace(/\.[a-z0-9]+$/i, "") || new URL(link).pathname.split("/").filter(Boolean).pop()?.replace(/[-_]+/g, " ") || new URL(link).hostname;
  // Google answers a private document with its sign-in page.
  if (/accounts\.google\.com\/(ServiceLogin|v3\/signin)/.test(response.url ?? "") || (type.includes("text/html") && /docs\.google\.com|drive\.google\.com/.test(target.url) && body.toString("utf8", 0, 4000).includes("ServiceLogin")))
    throw new AppError("Not shared publicly: set sharing to “Anyone with the link can view”.");
  if (type.includes("pdf") || body.subarray(0, 5).toString() === "%PDF-") return { title: fallbackTitle, text: await pdfText(body), source: link };
  if (type.includes("officedocument.wordprocessingml") || /\.docx$/i.test(name)) return { title: fallbackTitle, text: cleanText(docxText(body)), source: link };
  const raw = body.toString("utf8");
  if (target.kind === "csv" || type.includes("csv")) return { title: fallbackTitle, text: csvText(raw), source: link };
  if (type.includes("html")) {
    const h = htmlText(raw);
    return { title: h.title || fallbackTitle, text: h.text, source: link };
  }
  // Google Docs / Slides text export: the first line is the document's title.
  const text = cleanText(raw.replace(/^﻿/, ""));
  return { title: target.kind === "text" ? text.split("\n")[0].slice(0, 200) || fallbackTitle : fallbackTitle, text, source: link };
}

/** Read an uploaded file: a document becomes one article; a spreadsheet becomes a list of links to read. */
export async function readFile(name: string, bytes: Buffer): Promise<{ docs: Doc[]; links: { url: string; title?: string; category?: string }[] }> {
  if (bytes.length > MAX_FILE_BYTES) throw new AppError(`${name} is larger than 15 MB.`);
  const e = ext(name);
  const title = name.replace(/\.[a-z0-9]+$/i, "").replace(/[-_]+/g, " ").trim();
  if (e === "pdf") return { docs: [{ title, text: await pdfText(bytes) }], links: [] };
  if (e === "docx") return { docs: [{ title, text: cleanText(docxText(bytes)) }], links: [] };
  if (e === "txt" || e === "md" || e === "markdown") return { docs: [{ title, text: cleanText(bytes.toString("utf8")) }], links: [] };
  if (e === "html" || e === "htm") { const h = htmlText(bytes.toString("utf8")); return { docs: [{ title: h.title || title, text: h.text }], links: [] }; }
  if (e === "xlsx" || e === "csv") {
    let rows: string[][];
    if (e === "csv") rows = (Papa.parse<string[]>(bytes.toString("utf8"), { skipEmptyLines: true }).data ?? []) as string[][];
    else {
      const { readXlsx } = await import("@/lib/cx/publishing/xlsx");
      rows = readXlsx(new Uint8Array(bytes), (b) => new Uint8Array(inflateRawSync(b)));
    }
    const links = linksFromRows(rows);
    // A spreadsheet without links is itself the content (an FAQ table, a fee sheet…).
    if (!links.length) return { docs: [{ title, text: rows.map((r) => r.map((c) => String(c ?? "").trim()).join(" | ")).join("\n") }], links: [] };
    return { docs: [], links };
  }
  if (e === "doc" || e === "xls" || e === "ppt" || e === "pptx") throw new AppError(`.${e} is an old Office format: save it as .docx / .xlsx or PDF first.`);
  throw new AppError(`Unsupported file type. Use ${IMPORT_TYPES}.`);
}

async function save(projectId: string, userId: string, d: Doc, opts: { categoryId: string | null; tags: string[] }): Promise<ImportResult> {
  const text = d.text.trim();
  if (text.length < 20) return { source: d.source ?? d.title, ok: false, error: "No readable text found." };
  const body = `${text.slice(0, MAX_ARTICLE_CHARS)}${d.source ? `\n\nSource: ${d.source}` : ""}`;
  const title = (d.title || text.split("\n")[0]).trim().slice(0, 200) || "Imported article";
  const id = await saveArticle(projectId, userId, { title, body, category_id: opts.categoryId, tags: [...new Set(["imported", ...opts.tags])].slice(0, 20), status: "published" });
  return { source: d.source ?? d.title, ok: true, title, id };
}

/**
 * Import files and links as published articles. Links are read a few at a time; every source gets a result line
 * (imported, or why not), so one private document does not stop the rest.
 */
export async function importToKb(projectId: string, userId: string, input: { files: { name: string; bytes: Buffer }[]; links: string[]; categoryId?: string | null }): Promise<ImportResult[]> {
  const results: ImportResult[] = [];
  const queue: { url: string; title?: string; category?: string }[] = input.links.map((url) => ({ url: url.trim() })).filter((l) => /^https?:\/\//i.test(l.url));
  for (const f of input.files) {
    try {
      const r = await readFile(f.name, f.bytes);
      for (const d of r.docs) results.push(await save(projectId, userId, d, { categoryId: input.categoryId ?? null, tags: [] }));
      queue.push(...r.links);
    } catch (e) {
      results.push({ source: f.name, ok: false, error: e instanceof Error ? e.message : String(e) });
    }
  }
  const links = queue.slice(0, MAX_LINKS);
  if (queue.length > MAX_LINKS) results.push({ source: `${queue.length - MAX_LINKS} more links`, ok: false, error: `Only ${MAX_LINKS} links are read per import; import the rest separately.` });
  for (let i = 0; i < links.length; i += 4) {
    const batch = await Promise.all(links.slice(i, i + 4).map(async (l) => {
      try {
        const d = await readLink(l.url);
        return await save(projectId, userId, { ...d, title: l.title || d.title }, { categoryId: input.categoryId ?? null, tags: l.category ? [l.category.toLowerCase().slice(0, 40)] : [] });
      } catch (e) {
        return { source: l.url, ok: false, error: e instanceof Error ? e.message : String(e) } as ImportResult;
      }
    }));
    results.push(...batch);
  }
  return results;
}
