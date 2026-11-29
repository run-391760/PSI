export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  if (process.env.NEXT_PHASE === "phase-production-build") return;
  // Overlay API keys configured in-app (Settings → Integrated Apps) onto process.env before any code
  // reads them, so an in-app key takes effect on boot with no redeploy.
  await import("./lib/integrations/app-credentials").then((m) => m.loadAppCredentials()).catch(() => {});
  // Background jobs (site audits, rank checks, monitors) run inside the Node.js server process.
  if (process.env.LOCAL_WORKER === "false") return;
  const { startWorker } = await import("./lib/jobs/worker");
  startWorker();
}
