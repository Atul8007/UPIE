# 18 — Listing Normalization: Evidence & Solution

**Status:** Measured on an independent, held-out dataset (2026-12-02). Research prototype.

## 1. The problem

UPIE's matcher works on typed capability assertions. To get those assertions, merchants must either
adopt the extension or have their published listing text normalized. Before this work, normalization was the weak link:

1. **The coordinator never called the normalizer.** `normalizeMerchantAttributes` was used only by one
   conformance test. In the real discovery flow, raw listing text was never turned into capabilities.
2. **The normalizer recognised only the repository's own fixtures.** It mapped about 12 exact keys with
   exact values (`helmet_holder: "yes"`, `fabric_finish: "water resistant"`). It never read titles,
   bullets or descriptions, and 7 of the 12 vocabulary capabilities had no mapping at all.
3. **The existing 100% evaluation could not detect this.** `backpacks-eval-v1` feeds the matcher
   pre-structured assertions written by the same author, so it tests matching logic, not extraction.

## 2. Method

| Safeguard | How |
|---|---|
| Rules before data | [`LABELLING-GUIDE.md`](../tests/evaluation/labelled-dataset/LABELLING-GUIDE.md) was written before any case existed. It defines the labelling rules and three **unsafe error** classes: protection escalation, phantom helmet carry, and negation flip. |
| Independent labellers | Two separate agents wrote the data. Neither was allowed to read `implementation/` or the fixtures. |
| Real data | 62 real-listing cases from 60 product pages, 27 brands and 13 sites (India, UK, US). Every case records its source URL. Spot audit: 1,097 of 1,116 quoted strings (98.3%) match the saved pages verbatim. The rest are trimmed text, with 85–100% of their 5-word chunks found in the source. |
| Adversarial data | 51 synthetic cases probing negation, component-only waterproofing, rain covers sold separately, max load vs weight, bladder vs bag litres, cm/inch/Zoll, decimal commas, and German/French keys. |
| Unbiased split | sha256(case_id) decides the split: 50 dev, 63 test. Per-case failures are printed **only** for dev. |
| One-shot test | The extractor was tuned on dev only. The test split was scored once, after tuning was frozen. |

Reproduce with:
`npm run eval:normalizer -- --split test` (aggregates only) or `--split dev --show-failures`.

## 3. Results

Held-out **test** split, 63 cases ([`latest-normalizer-test.json`](../tests/evaluation/benchmark-report/latest-normalizer-test.json)):

| Normalizer | Precision | Recall | F1 | F1 (real listings) | Unsafe errors |
|---|---|---|---|---|---|
| Original `normalizeMerchantAttributes` | 0.00 | 0.00 | **0.00** | 0.00 | 0 (it asserts nothing) |
| New `extractListingCapabilities` | 0.94 | 0.90 | **0.92** | 0.90 | **8 (in 7 of 63 cases)** |

Recall per capability on test, new extractor: laptop present 1.00, aero shell 1.00, condition 1.00,
laptop size 0.95, hydration 0.94, weight 0.92, reflective 0.92, expandable 0.91, water protection 0.88,
capacity 0.86, material 0.84, helmet carry 0.73.

How the score developed (dev split):

| Stage | F1 (all dev) | F1 (real dev) | Unsafe |
|---|---|---|---|
| Written from the guide, before seeing data | 0.944 (adversarial only) | — | 1 |
| First contact with real listings | 0.909 | 0.869 | 8 |
| After general fixes from real dev data | 0.978 | 0.968 | 0 |

Dev F1 on real listings is 0.97; held-out is 0.90. That gap is the expected cost of tuning, and it is
why the dev number must not be quoted as the result.

## 4. What real listings taught us

These patterns only appeared in real data, and each is now handled as a general rule:

- **"Waterproof: Yes" backed only by a rain cover.** Retailer spec flags often mean "comes with a rain
  cover". A bare yes/no flag with no IP rating, welded construction or body-level claim is capped at
  `rain_resistant` when the listing credits an included rain cover.
- **Spec keys named after a feature, with the information in the value.** For example,
  `WATERPROOF: Water repellent` and `Waterproof: No`. The value decides, not the key.
- **Sub-compartment volumes and size variants.** `Main Compartment: 16.5L` vs `Total Capacity: 21L`,
  `Capacity: 25L or 40L`, `22L, 24L expanded`, and accessory inserts (`10l, 20l or 30l`).
- **Self-contradicting pages** (`20 liter capacity` vs `Capacity: 25L`) now produce `conflicted`, in
  line with UPIE's "no silent winner" invariant.
- **Hedges, product names and look-alikes.** "nearly water-resistant", the "Tech Aero" product name,
  "helmet visor compartment", "pocket for shoes, helmet carry strap", "hydra bag".

## 5. The solution

`extractListingCapabilities` ([`extraction.ts`](../implementation/packages/capability-model/src/extraction.ts)) is deterministic and auditable:

- Reads the title, bullets, description and spec table, in any key naming or casing, with NFKC Unicode folding.
- Handles negation and deferral scope: "no", "without", "not included", "sold separately", "optional".
- Never upgrades protection from a component-only claim (zips, pockets, liners, closures).
- Every assertion links to an evidence record quoting the exact source text, tagged
  `merchant_listing` / `source_attributed` with `verification_method: deterministic_text_extraction@2.0.0`.
  Nothing is ever marked verified.
- Anything not mentioned stays unasserted, so unknown remains unknown.

## 6. Limits and the honest reading

- **8 unsafe errors in 63 held-out cases means extraction alone is not safe enough to confirm a
  functional match.** Extracted assertions should stay at `merchant_listing` tier, and buyer intents
  with strict requirements should demand stronger evidence tiers. The matcher already supports this
  through `EvidenceTierFilter`.
- The test split is now **spent**. Fixing its failures would contaminate it. Further iteration needs a
  fresh, independently collected test set (v2), ideally labelled by people rather than a model.
- Both labellers were AI agents following a written guide. Labels on borderline cases (for example
  "Waterproof: Yes" plus a rain cover) involve judgement. Disagreements are recorded in each case's `notes`.
- The vocabulary covers only backpacks. Other categories need their own vocabulary and dataset.
- The extractor is **not yet wired into the coordinator's fallback path**. Doing so is a product
  decision (see `docs/11-open-questions.md`).
