import { AppError } from "@/lib/domain";
import { brandUser } from "@/lib/cx/inbox/guard";
import { inboxRevision } from "@/lib/cx/inbox/revision";

export async function GET(req: Request) {
  const params = new URL(req.url).searchParams;
  try {
    const { project } = await brandUser(params.get("brand") ?? "", { write: false });
    const revision = await inboxRevision(project.id, params.get("listening") === "1");
    return Response.json({ revision }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    const status = error instanceof AppError ? error.status : 500;
    return Response.json({ error: status === 500 ? "Could not check inbox updates." : (error as AppError).message }, { status });
  }
}
