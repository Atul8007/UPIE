# 13 — Extension & Vocabulary Governance

## 1. Namespace Migration & Authority Binding

- **Retired placeholder:** `com.example.shopping.functional_discovery` / `com.example.vocab.backpack` are no longer used.
- **Current controlled namespace:** `io.github.atul8007.shopping.functional_discovery` (vocabulary `io.github.atul8007.vocab.backpack@2026-12-01`) with canonical `$id` `https://atul8007.github.io/UPIE/schemas/io.github.atul8007.shopping.functional_discovery.json`.
- **Authority Binding check:** Per UCP `overview/index.md`, reversing `atul8007.github.io` yields `io.github.atul8007`, which is a label-aligned prefix of `io.github.atul8007.shopping.functional_discovery`.
- **Public-suffix production requirement:** UCP notes that `github.io` is a shared public suffix where independent GitHub accounts sit under `io.github.*`. Before any production deployment or formal UCP Enhancement Proposal (EP), migrate the namespace and schema hosting to an exclusively controlled registrable domain (e.g., `org.upie.*` / `upie.org`).

## 2. Versioning & Compatibility Policy

- Extension versions follow `YYYY-MM-DD` (`2026-12-01`), advancing independently of `ucp.version`.
- `requires.protocol` (`min: "2026-08-25"`) and `requires.capabilities` (`dev.ucp.shopping.catalog.search` and `catalog.lookup` `min: "2026-08-25"`) constrain compatible UCP hosts.
- **Backwards-compatible additions:** optional capability fields, new enum values in open vocabularies, additional optional evidence metadata fields.
- **Breaking changes:** renaming/removing capabilities, changing UN/CEFACT Rec20 canonical units, tightening mandatory fields — require a new `YYYY-MM-DD` version.

## 3. Graduation Path to Core UCP (`dev.ucp.*`)

Per `Universal-Commerce-Protocol/ucp/docs/documentation/contributing.md`:
1. Host and validate under the vendor namespace across independent merchant implementations.
2. Demonstrate passing `ucp-schema lint`, composed `ucp-schema validate`, and multi-party conformance tests.
3. Submit a formal Enhancement Proposal (EP) issue for Domain Tech Council (DTC) review (`Proposal` -> `Provisional` -> `Implemented`).

