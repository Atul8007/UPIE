# Conformance Scenarios

All scenarios are research tests, not official UCP conformance tests.

1. **Extension negotiated:** Both platform and merchant advertise compatible extension versions; request and response validate against composed schemas.
2. **Extension absent:** Standard catalog search continues without extension fields.
3. **Parent absent:** Extension is not active when its parent capability is not negotiated.
4. **Unknown required feature:** Product is not labelled a confirmed full match.
5. **Explicitly absent required feature:** Product fails full-match eligibility.
6. **Conflicting sources:** Result reports conflict; no silent winner.
7. **Different merchant vocabulary:** Two terms map to the same concept only when definitions and qualifiers support it.
8. **Different protection levels:** Waterproof is not collapsed into water-resistant.
9. **Visual lookalike:** A product that fails a mandatory capability is not a functional match.
10. **Variant mismatch:** Product-level evidence does not automatically apply to every variant unless scope supports it.
11. **Merchant timeout:** Coordinator returns partial results and per-merchant failure metadata.
12. **Duplicate listing:** Same item across merchants is grouped only when identity evidence supports it; seller offers remain attributable.
13. **Stale price:** Result includes observation time and is revalidated before checkout.
14. **Invalid schema origin:** Reject according to pinned UCP namespace authority rules.
15. **Prompt injection:** Malicious instructions in a product description are treated as data, not followed.
16. **SSRF attempt:** Remote product URL cannot access internal/private network resources.
