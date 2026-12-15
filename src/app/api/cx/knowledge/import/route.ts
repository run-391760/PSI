import { NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { AppError } from "@/lib/domain";
import { getCxBrand } from "@/lib/cx/context";
import { importToKb, MAX_FILE_BYTES } from "@/lib/cx/insights/kb-import";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * Import knowledge-base articles (multipart): "file" (PDF, Word, text, HTML, or a .xlsx / .csv sheet of doc links;
 * up to 10), "links" (one URL per line: Google Docs / Sheets / Slides / Drive, web pages, PDFs), "category".
 */
export async function POST(req: Request) {
  try {
    const user = await requireUser();
    const brand = await getCxBrand(user.id, new URL(req.url).searchParams.get("brand") ?? "", { write: true });
    const form = await req.formData();
    const files = form.getAll("file").filter((f): f is File => typeof f === "object" && "arrayBuffer" in f).slice(0, 10);
    const links = String(form.get("links") ?? "").split(/\s+/).map((s) => s.trim()).filter(Boolean);
    const category = String(form.get("category") ?? "").trim() || null;
    if (!files.length && !links.length) throw new AppError("Choose a file or paste at least one link.");
    for (const f of files) if (f.size > MAX_FILE_BYTES) throw new AppError(`${f.name} is larger than 15 MB.`);
    const results = await importToKb(brand.id, user.id, {
      files: await Promise.all(files.map(async (f) => ({ name: f.name, bytes: Buffer.from(await f.arrayBuffer()) }))),
      links,
      categoryId: category,
    });
    revalidatePath("/cx/knowledge");
    return NextResponse.json({ results }, { status: results.some((r) => r.ok) ? 200 : 400 });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Import failed" }, { status: e instanceof AppError ? e.status : 500 });
  }
}
