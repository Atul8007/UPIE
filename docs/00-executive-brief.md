# 00 — Executive Brief

## Project

**UPIE — Universal Product Intelligence Engine:** a research and prototype engineering project demonstrating how Universal Commerce Protocol (UCP) participants can express structured product capabilities, submit requirement-relative discovery intents, and return comparable, evidence-backed alternatives across independent merchants.

## One-line idea

Enable an AI shopping agent to request a product by what it must do—not merely by brand or keywords—and receive attributed, evidence-backed functional comparisons across participating UCP merchants without a universal product database.

## Originating user problem

A shopper wanted a backpack functionally comparable to a Ducati motorcycle backpack while remaining open to other brands. Existing keyword and category search failed to capture hard vs. soft feature requirements, collapsed distinct protection levels (e.g., waterproof vs. water-resistant vs. water-repellent), hid missing attributes, and operated only against one merchant's catalogue at a time.

## Selected architecture ([ADR-001](../architecture/decisions/ADR-001-integration-strategy.md))

Verified against `Universal-Commerce-Protocol/ucp` (`d4f28a0`, `v2026-08-25`+) and `ucp-schema` (`673ed6f`):

1. **Vendor Container Extension (`io.github.atul8007.shopping.functional_discovery`):** Extends `dev.ucp.shopping.catalog.search` and `dev.ucp.shopping.catalog.lookup` using UCP's container-mirroring `$defs` composition, reusing UCP `price` (minor units), UN/CEFACT Rec20 `Measure`/`Unit`, `variant.barcodes[]`, and `ucp` metadata envelopes.
2. **Permissioned Discovery Coordinator:** Discovers consented merchants via `/.well-known/ucp`, enforces UCP Authority Binding and RFC 6890 SSRF controls, negotiates capabilities, falls back safely to standard `POST /catalog/search` when the extension is unsupported, normalizes vocabularies, surfaces `unknown` and `conflicted` states, clusters duplicate GTIN/EAN listings while keeping merchant attribution, and revalidates live offers via `POST /catalog/lookup`.
3. **Category-Scoped Vocabulary & Evidence Model:** Starts with backpacks (`io.github.atul8007.vocab.backpack@2026-12-01`) with explicit semantic states (`asserted`, `explicitly_absent`, `unknown`, `not_applicable`, `not_provided`, `conflicted`) and typed provenance (`certification`, `independent_test`, `manufacturer_document`, `merchant_listing`, `seller_claim`, etc.).

## Verified milestone status

The TypeScript + Node.js proof-of-concept under `implementation/` runs end-to-end against three independent HTTP mock UCP merchants (`merchant-a`, `merchant-b`, `merchant-c`) and an independent 30-case evaluation suite (`backpacks-eval-v1`), generating reproducible validation and benchmark reports in `tests/evaluation/benchmark-report/`.

## Current status disclaimer

Research & experimental prototype only. `io.github.atul8007.shopping.functional_discovery` is a **non-normative** vendor extension, not an official `dev.ucp.*` specification, and has not been submitted as an approved UCP Enhancement Proposal.

