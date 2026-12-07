# AI Detector & Humanizer — System Design

Route `/ai-detector` (SEO → Optimize → Content). A content-team tool to flag AI-style / copied / thin
writing, check SEO & AI-search readiness, and rewrite for clarity **without changing any fact** — with
before/after versions and approvals saved. Grounded in the PU "Content Intelligence" PRD.

## Design principles (non-negotiable, from the PRD)
- **A hint, not proof** (AI-02): the UI shows a *label* (`Looks human / AI / Mixed / Can't tell / Too short /
  Language not checked`), **never a numeric AI %**. Per-provider probabilities are kept for QA only.
- **Abstain over guess** (AI-04): a directional label is offered only on detector agreement; disagreement,
  short text (<300 words) or non-English abstains.
- **No zero-error claim** (AI-05): detection never decides a person or blocks publishing on its own.
  **100% precision is impossible and must never be claimed.** The achievable bar is high precision with
  calibrated abstention — and calibration needs a labelled PU corpus we do not yet have.
- **Facts are sacred** (EDIT-02): a rewrite that changes any number, date, name, qualifier or link is
  withheld. **Humanise = write well, not evade a detector.**

## Architecture / data flow
```
          ┌────────────────────────── analyze ──────────────────────────┐
 text ──► │ detectEnsemble ─┬─ detectAi (heuristic, offline)             │
          │                 └─ runDetectors ─► GPTZero / Originality /    │ ─► detector (EnsembleResult)
          │                                     Winston / Pangram /        │
          │                                     Copyleaks   (combineVerdicts, abstaining)
          │ contentChecks (thin / repetition / readability / AEO)         │ ─► checks[]
          │ externalOriginality ─► Originality.ai / Winston (plagiarism)   │ ─► originality
          │ buildFindings ─────────────────────────────────────────────► │ ─► findings[]  (REP-03)
          └──────────────────────────────────────────────────────────────┘ ─► saved to ai_docs

          ┌────────────────────────── humanize ─────────────────────────┐
 doc  ──► │ humanize (LLM, fact-preserving, bracket placeholders)        │ ─► rewrite + changes[]
          │ factGuard  = deterministic number/date/url diff + LLM entail │ ─► violations[] (EDIT-02)
          │ scoreArticulation = 7-dim 1..5 rubric, equal-or-better gate  │ ─► dims[] / pass (EDIT-04)
          │ status = passed ⇔ factGuard.ok && articulation.pass          │
          └──────────────────────────────────────────────────────────────┘ ─► withheld if blocked (no approval)
```

## Modules (`src/lib/ai-studio/`)
| File | Responsibility | PRD |
|---|---|---|
| `detect.ts` | Offline stylometric heuristic (burstiness, clichés, connectors, repetition); abstains <300w / Indic. | AI-02 |
| `detectors.ts` | Licensed vendor adapters (GPTZero, Originality.ai, Winston, Pangram, Copyleaks) behind one `ProviderVerdict`; configured = key present. | AI-01 |
| `ensemble.ts` | `combineVerdicts` (pure): agreement → label+band; disagreement → abstain; no providers → heuristic fallback. Never emits a %. | AI-02/04 |
| `quality.ts` | Deterministic thin/repetition/readability/AEO checks. | QUAL-01 |
| `originality.ts` | External plagiarism via Originality.ai/Winston; explicit "no coverage" when absent (never fabricates a score). | QUAL-02 |
| `fact-guard.ts` | Layer 1 deterministic token diff (numbers/money/%/dates/URLs/emails) + Layer 2 LLM entailment. Critical violation ⇒ withhold. | EDIT-02 |
| `articulation.ts` | 7-dimension 1–5 rubric on original vs rewrite; pass only if **every** dimension is equal-or-better. | EDIT-04 |
| `findings.ts` | Normalises all signals into one evidence-labelled `Finding[]` (VERIFIED/DATA/INFERRED/CONFIRM). | REP-03 |
| `store.ts` | `ai_docs` persistence; hash-dedupe; editing text clears rewrite+approval; a withheld rewrite can't be approved. | ACC-03 |

## Configuration (no redeploy)
Detector/plagiarism keys are in the in-app credential system (`app-credentials.ts` CONFIGURABLE, AES-256-GCM,
overlaid on `process.env`). Set them at **Settings → Integrated apps → "AI content detectors" → Configure**:
`GPTZERO_API_KEY`, `ORIGINALITY_API_KEY`, `WINSTON_API_KEY`, `PANGRAM_API_KEY`, `COPYLEAKS_EMAIL` +
`COPYLEAKS_API_KEY`. The humanizer/fact-guard/articulation use the shared LLM key (Anthropic/OpenAI/Gemini/Sarvam).
With no detector key the detector degrades to the labelled heuristic.

## Accuracy model — how far this can go
- **Detection:** with ≥2 licensed detectors agreeing, precision follows the vendors' published rates (~1–2% FPR)
  and the ensemble *raises* precision by abstaining on disagreement — at the cost of coverage. It is **not**
  independently calibrated on PU content, so it stays a strong hint until a corpus exists.
- **Tone changer:** the fact guard makes rewrites **fact-safe by construction** for anything machine-checkable
  (numbers, dates, money, links) and LLM-checked for semantic claims; the articulation guard blocks quality
  regressions. This is the closest honest equivalent of "100% safe" — it withholds rather than risk a change.

## To reach the PRD's AI-04 validation gate (not code — program work)
1. Collect ≥1,000 known-human + ≥1,000 known-AI PU documents per cohort, with consent and adjudication.
2. Freeze thresholds; run a blind bake-off; measure FPR (≤1%, UB ≤2%), recall (≥80%), coverage (≥70%).
3. Independent QA signs off; publish dated results in a trust panel; revalidate on model/vendor change.

## PRD coverage (code layer)
**Implemented:** AI-01 adapters, AI-02 labels+abstention, QUAL-01 checks, QUAL-02 external originality,
EDIT-01 humanize, EDIT-02 fact guard, EDIT-04 articulation guard, REP-03 finding contract, before/after +
approvals (ACC-03 subset).
**Not built (needs org/data/legal):** AI-03/AI-04 corpus + validation gate, fact registry (FACT-*), evidence
ledger + audit hash-chain (ACC-02), scoring/publication gate (SCORE-*), sensitive topics, consent (MEDIA-01),
RBAC gating, reproducibility manifest (REP-01).

## Data model — `ai_docs`
`id, owner_id, title, original, original_hash, humanized, instructions, detector (jsonb), checks,
originality, fact_guard, articulation, findings, changes, humanize_status (passed|blocked), status
(draft|approved), approved_by, approved_at, created_at, updated_at`.
