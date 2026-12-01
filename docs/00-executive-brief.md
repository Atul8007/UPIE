# 00 — Executive Brief

## Project

UCP Functional Product Discovery: a research project exploring how UCP-compatible commerce systems could express product capabilities and discover functionally suitable alternatives across participating merchants.

## One-line idea

Enable an AI shopping agent to ask for a product based on what it must do—not merely its name, brand, or keywords—and receive comparable, evidence-backed alternatives from participating merchants.

## Originating user problem

A shopper wanted a backpack similar to a Ducati backpack, with comparable features, but was open to other brands. Existing search made it difficult to identify all relevant features, interpret inconsistent descriptions, and locate products that were functionally suitable rather than merely visually similar.

## Design problem

Independent commerce systems maintain different product representations, attribute structures, and discovery mechanisms. This makes it difficult for agents to interpret product capabilities consistently and discover suitable alternatives across merchant boundaries.

## Proposed direction to investigate

A hybrid design is a promising hypothesis, not a settled decision:

1. A common, extensible representation of product capabilities and evidence.
2. A merchant-side UCP catalogue extension so participating merchants can accept structured capability requirements and/or return capability metadata.
3. A separate coordination mechanism for cross-merchant discovery, unless research shows UCP's existing service/capability model offers a cleaner native design.
4. A standardized result model describing match relationship, feature-level outcomes, missing information, evidence, merchant attribution, and freshness.

## Critical distinction

A catalogue extension can improve search within one merchant's catalogue. It does not automatically federate search across multiple merchants. Federation must be explicitly designed, authorized, and tested.

## Success criterion

An AI agent sends one functional discovery intent and receives results from at least three independently implemented mock merchants, with each result showing which required capabilities are met, missing, unknown, or contradicted, and where the supporting evidence came from.

## Current status

Research only. The project is not an official UCP extension and has no maintainer approval. All schemas in this repository are experimental drafts.
