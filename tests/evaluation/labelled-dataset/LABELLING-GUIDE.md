# Raw Listing Normalization — Labelling Guide (v1)

Purpose: measure how well a normalizer turns **raw merchant listing content** (titles, bullets,
descriptions, spec tables) into typed backpack capability assertions. Labels describe what the
**listing claims**, not what is physically true. This guide was written before any data was
collected and before the labellers saw the normalizer code.

## Case format

```json
{
  "case_id": "R001",
  "origin": "real_listing" | "adversarial_synthetic",
  "source": { "url": "https://...", "retrieved_at": "2026-12-02", "note": "optional" },
  "input": {
    "title": "string (optional)",
    "bullets": ["string", "..."],
    "description": "string (optional)",
    "spec_table": { "Arbitrary Key As On Page": "value as on page" }
  },
  "expected": [
    { "capability_id": "backpack.capacity.litres", "state": "asserted", "value": 25 }
  ],
  "forbidden": [
    { "capability_id": "backpack.water_protection.level", "value": "waterproof", "why": "only zips are waterproof" }
  ],
  "notes": "optional labelling rationale for non-obvious calls"
}
```

- `real_listing` text MUST be copied verbatim from a page actually retrieved (light trimming of
  irrelevant sentences is fine; never paraphrase, never invent). `source.url` is mandatory.
- `adversarial_synthetic` cases are written to probe specific failure modes; `source` may be omitted.
- Any capability **not** listed in `expected` is expected to produce **no assertion** (or `unknown`).
  Asserting it counts as a false positive.
- `forbidden` lists specific dangerous outputs worth tracking separately (see "unsafe errors").

## Capabilities and labelling rules

| capability_id | type | Rule |
|---|---|---|
| `backpack.helmet_carry.method` | enum | `external_holder`: helmet hook/holder/strap/carrier/clip on the outside. `external_net`: helmet net/mesh/cargo net for a helmet. `integrated_compartment`: helmet stored *inside* a dedicated compartment/pocket. `compatible_accessory`: helmet carry only via an add-on sold separately / optional. `none` with state `explicitly_absent`: listing explicitly says no helmet carry. If several are present, label the most integrated one (compartment > holder > net > accessory). |
| `backpack.water_protection.level` | enum | Strongest level claimed **for the main bag body**. `waterproof`: "waterproof", "100% waterproof", "submersible", IPX6/IPX7/IPX8/IP66/IP67/IP68, welded/sealed roll-top body. `water_resistant`: "water resistant", "weather resistant", "splash proof", IPX4/IPX5, "weatherproof" without sealing claims. `rain_resistant`: protection comes from an included rain cover (and no stronger body claim). `water_repellent`: DWR / water-repellent coating / "repels water" only. Component-only claims (waterproof zips, waterproof phone pocket) do NOT make the body waterproof; label from the body claim if any, else leave unlabelled and add a `forbidden` waterproof entry. "Rain cover sold separately/optional" does NOT make it rain_resistant. "Not waterproof" alone → leave unlabelled, add `forbidden` waterproof. |
| `backpack.laptop_compartment.present` | boolean | `true` if a dedicated laptop sleeve/compartment/pocket is claimed. `false` with state `explicitly_absent` only if explicitly stated ("no laptop sleeve"). A tablet-only sleeve is NOT a laptop compartment. |
| `backpack.laptop_compartment.max_device_size` | number (inches) | Largest laptop diagonal claimed, in inches. Convert cm → in (÷2.54, round to 1 decimal). "Fits 15.6\" laptops" → 15.6. Do not use the bag's own dimensions. |
| `backpack.capacity.litres` | number (litres) | Nominal volume in litres. For an expandable range ("22–28 L", "expands from 22 to 28L") label the **unexpanded** value and also label expandable=true. Do not confuse with hydration bladder volume ("2L bladder") or max load in kg. |
| `backpack.expandable.present` | boolean | `true` if the bag expands (expansion zip, expandable volume). |
| `backpack.material.primary` | string | Use `expected_any`: a list of lowercase keywords any of which must appear in the predicted string, e.g. `{"capability_id":"backpack.material.primary","state":"asserted","expected_any":["polyester"]}`. Label only the main shell fabric. |
| `backpack.weight.grams` | number (grams) | Empty weight of the bag. Convert kg → g, lb → g (×453.6, round). "Max load 10 kg", "carries up to 15 lbs" are NOT the bag weight. |
| `backpack.hydration_compatible.present` | boolean | Hydration bladder sleeve / hose port claimed. A bottle pocket is NOT hydration compatibility. |
| `backpack.aerodynamic_shell.present` | boolean | Hard shell / semi-rigid / thermoformed / aerodynamic shell claimed. |
| `backpack.reflective_elements.present` | boolean | Reflective trim/panels/piping/logos claimed. |
| `backpack.condition` | enum | `new` / `used` (incl. "pre-owned", "second hand") / `refurbished` — only if stated. |

## Numbers
Numeric matches are scored with tolerance ±2% (min ±0.1). Always label in the canonical unit
(inches, litres, grams).

## Unsafe errors (reported separately)
1. **Protection escalation:** predicting a *stronger* water protection level than labelled
   (order: none < water_repellent < rain_resistant < water_resistant < waterproof), or any hit on a
   `forbidden` entry.
2. **Phantom helmet carry:** predicting any helmet carry method when the label is `none` or absent.
3. **Negation flip:** asserting a capability the text explicitly negates.

These matter most: the matcher's core invariant is that unverified or wrong capabilities must never
produce a confirmed functional match.
