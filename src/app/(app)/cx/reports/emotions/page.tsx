import type { Metadata } from "next";
import { requirePageUser } from "@/lib/auth";
import { cxContext } from "@/lib/cx/context";
import { mediaLabel } from "@/lib/cx/ops/model";
import { reportContext } from "@/lib/cx/reports/data";
import { drillBase, emotionView } from "@/lib/cx/reports/listening";
import { dmy, rangeLabel, previousRange, SENTIMENT_COLOR, SENTIMENT_LABEL, SENTIMENTS } from "@/lib/cx/reports/model";
import { EMOTION_LABEL, type Emotion } from "@/lib/cx/sentiment-model";
import { NoBrand } from "@/components/cx/insights/common";
import { ReportEmpty, ReportFrame } from "@/components/cx/reports/frame";
import { ColumnChartK, DrillTableK, IntervalSelect, LineChartK, ParamSelect, PieChartK, PostListK, TileRow, Widget } from "@/components/cx/reports/kit";

export const metadata: Metadata = { title: "Emotion Analysis" };
type SP = Record<string, string | string[] | undefined>;

/** One colour per emotion: warm reds for anger and frustration, greens and blues for joy, pride, gratitude. */
const EMOTION_COLOR: Record<string, string> = {
  joy: "#16a34a", pride: "#0d9488", gratitude: "#059669", love: "#db2777", excitement: "#f59e0b", humor: "#a855f7", hope: "#0ea5e9",
  neutral: "var(--series-1)", confusion: "#94a3b8", concern: "#eab308", disappointment: "#f97316", frustration: "#ea580c", anger: "#dc2626", sadness: "#6366f1", fear: "#7c3aed",
};
const label = (e: string) => EMOTION_LABEL[e as Emotion] ?? e;

/** Emotion Analysis: every conversation bifurcated by the emotion the AI read in it (beyond positive / negative). */
export default async function EmotionsPage({ searchParams }: { searchParams: Promise<SP> }) {
  const user = await requirePageUser();
  const sp = await searchParams;
  const { brand, switcher } = await cxContext(user.id, sp);
  if (!brand) return <NoBrand title="Emotion Analysis" />;
  const ctx = await reportContext(brand, sp);
  const v = await emotionView(ctx, sp);
  const base = drillBase(ctx);
  const range = rangeLabel(ctx.filters.range);
  const prev = previousRange(ctx.filters.range);
  const series = v.keys.map((k) => ({ key: k, label: label(k), color: EMOTION_COLOR[k] ?? "var(--series-2)" }));
  const names = Object.fromEntries(v.entities.map((e) => [e.id, e.name]));
  const entOptions = [{ value: "", label: ctx.scope.isDefault ? `All of ${brand.name}` : "All selected" }, ...v.entities.map((e) => ({ value: e.id, label: e.name }))];
  const ent = (id: string) => id || undefined;
  const emDrill = (e: string, extra: Record<string, unknown> = {}) => ({ ...base, ...extra, dims: { emotion: e }, title: `${label(e)} · ${range}` });
  const negativeShare = (e: { count: number; negative: number }) => (e.count ? Math.round((e.negative / e.count) * 100) : 0);

  return (
    <ReportFrame ctx={ctx} switcher={switcher} page="emotions" title="Emotion Analysis" mediaOptions={v.mediaOptions} filters={{ scope: true, media: true, basis: true }}>
      {v.empty ? (
        <ReportEmpty brand={brand.id} what="Emotion Analysis splits conversations (listening mentions and tickets) by the emotion the AI reads in each one: joy, pride, gratitude, hope… concern, frustration, anger, fear, with sarcasm and humor." />
      ) : !v.totals.scored ? (
        <Widget id="cx-reports.emotions.pending" title="Emotion Analysis" bare>
          <p className="py-10 text-center text-[13px] text-text-3">None of the {v.totals.conversations.toLocaleString("en-US")} conversations in this period has been read by AI yet. New mentions and tickets get an emotion as they arrive, and older ones are filled in hourly (Settings → Integrated Apps → AI).</p>
        </Widget>
      ) : (
        <>
          <Widget id="cx-reports.emotions.kpis" title="Overview" bare
            table={{ columns: ["Emotion", "Conversations", "% of read", "Change %"], rows: v.emotions.map((e) => [label(e.emotion), e.count, Math.round(e.pct * 10) / 10, e.change == null ? null : Math.round(e.change * 100) / 100]) }}>
            <TileRow
              tiles={[
                { key: "read", label: "Read by AI", value: v.totals.scored.toLocaleString("en-US"), info: `${v.totals.scored} of ${v.totals.conversations} conversations have an emotion${v.totals.unscored ? "; older ones are filled in hourly" : ""}.`, drill: { ...base, title: `All conversations · ${range}` } },
                ...v.emotions.slice(0, 5).map((e) => ({
                  key: e.emotion, label: label(e.emotion), value: e.count.toLocaleString("en-US"), change: e.change, upIsGood: !["anger", "frustration", "disappointment", "sadness", "fear", "concern", "confusion"].includes(e.emotion),
                  badge: `${Math.round(e.pct)}% of read`, info: `Change vs ${rangeLabel(prev)}`, drill: emDrill(e.emotion),
                })),
                { key: "sarcasm", label: "Sarcastic", value: v.totals.sarcasm.toLocaleString("en-US"), info: "Sarcastic conversations (sarcastic praise counts as negative)." },
                { key: "humor", label: "Humor / banter", value: v.totals.humor.toLocaleString("en-US"), info: "Humorous or banter conversations." },
              ]}
            />
          </Widget>

          <Widget id="cx-reports.emotions.overtime" title="Emotions Over Time"
            actions={<><IntervalSelect value={ctx.filters.interval} /><ParamSelect param="ot" value={v.overTime.entity} options={entOptions} label="Scope" /></>}
            table={{ columns: ["Period", ...v.keys.map(label)], rows: v.overTime.data.map((r) => [dmy(String(r.key)), ...v.keys.map((k) => Number(r[k] ?? 0))]) }}>
            <LineChartK data={v.overTime.data} series={series} drill={{ base: { ...base, entity: ent(v.overTime.entity) }, series: "dims.emotion", x: "bucket" }} interval={ctx.filters.interval} yLabel="Number of conversations" height={320} />
          </Widget>

          <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
            <Widget id="cx-reports.emotions.share" title="Emotion Share" table={{ columns: ["Emotion", "Conversations"], rows: v.emotions.map((e) => [label(e.emotion), e.count]) }}>
              <PieChartK slices={v.emotions.map((e) => ({ key: e.emotion, label: label(e.emotion), value: e.count, color: EMOTION_COLOR[e.emotion] }))} drill={{ base, series: "dims.emotion" }} height={300} />
            </Widget>
            <Widget id="cx-reports.emotions.by-sentiment" title="Emotion and Sentiment" info="How each emotion splits into positive, negative and neutral (sarcasm turns praise negative)."
              table={{ columns: ["Emotion", ...SENTIMENTS.map((s) => SENTIMENT_LABEL[s]), "Negative %"], rows: v.emotions.map((e) => [label(e.emotion), e.positive, e.negative, e.neutral, negativeShare(e)]) }}>
              <ColumnChartK data={v.emotions.map((e) => ({ key: e.emotion, positive: e.positive, negative: e.negative, neutral: e.neutral }))} catLabels={Object.fromEntries(v.keys.map((k) => [k, label(k)]))} horizontal
                series={SENTIMENTS.map((s) => ({ key: s, label: SENTIMENT_LABEL[s], color: SENTIMENT_COLOR[s] }))} drill={{ base, series: "sentiment", x: "dims.emotion" }} height={Math.max(220, v.emotions.length * 34 + 70)} />
            </Widget>
          </div>

          <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
            <Widget id="cx-reports.emotions.by-scope" title="Emotions By Scope (%)" info="Each scope's read conversations as 100%, split by emotion."
              table={{ columns: ["Scope", ...v.keys.map(label), "Read"], rows: v.byEntity.map((r) => [r.name, ...v.keys.map((k) => r[k] ?? 0), r.total]) }}>
              <ColumnChartK data={v.byEntity} catLabels={names} mode="percent" series={series} drill={{ base, series: "dims.emotion", x: "entity" }} yLabel="% of conversations" height={Math.max(260, v.byEntity.length * 30 + 120)} />
            </Widget>
            <Widget id="cx-reports.emotions.by-media" title="Emotions By Media Type (%)"
              table={{ columns: ["Media type", ...v.keys.map(label), "Read"], rows: v.byMedia.map((r) => [mediaLabel(r.key), ...v.keys.map((k) => r[k] ?? 0), r.total]) }}>
              <ColumnChartK data={v.byMedia} catLabels={Object.fromEntries(v.byMedia.map((r) => [r.key, mediaLabel(r.key)]))} mode="percent" series={series} drill={{ base, series: "dims.emotion", x: "mediaType" }} yLabel="% of conversations" height={320} />
            </Widget>
          </div>

          <Widget id="cx-reports.emotions.table" title="Emotions By Brand" table={{ columns: ["Scope", ...v.keys.map(label)], rows: v.byEntity.map((r) => [r.name, ...v.keys.map((k) => r[k] ?? 0)]) }}>
            <DrillTableK
              columns={[{ label: "Scope" }, ...v.keys.map((k) => ({ label: label(k) }))]}
              rows={v.byEntity.map((r) => [
                { v: r.name, drill: { ...base, entity: r.key, title: `${r.name} · ${range}` } },
                ...v.keys.map((k) => ({ v: (r[k] ?? 0).toLocaleString("en-US"), drill: { ...base, entity: r.key, dims: { emotion: k }, title: `${label(k)} · ${r.name}` } })),
              ])}
            />
          </Widget>

          <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
            <Widget id="cx-reports.emotions.top" title={`Top ${label(v.top.emotion)} Posts`} info="Strongest first, then engagement, then newest."
              actions={<><ParamSelect param="em" value={v.top.emotion} options={v.keys.map((k) => ({ value: k, label: label(k) }))} label="Emotion" /><ParamSelect param="tp" value={v.top.entity} options={entOptions} label="Scope" /></>}
              table={{ columns: ["Date", "Author", "Text", "Link"], rows: v.top.posts.map((p) => [dmy(p.at), p.author, p.title || p.text, p.url ?? ""]) }}>
              <PostListK posts={v.top.posts} drill={{ ...base, entity: ent(v.top.entity) }} empty="No posts with this emotion in this period." />
            </Widget>
            <Widget id="cx-reports.emotions.sarcasm" title="Sarcastic Posts" info="Sarcasm can read as praise; these need a careful reply."
              table={{ columns: ["Date", "Author", "Text", "Link"], rows: v.sarcastic.map((p) => [dmy(p.at), p.author, p.title || p.text, p.url ?? ""]) }}>
              <PostListK posts={v.sarcastic} drill={base} empty="No sarcastic posts in this period." />
            </Widget>
          </div>
        </>
      )}
    </ReportFrame>
  );
}
