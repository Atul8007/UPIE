# 14 — Merchant Onboarding, Consent, and Authorization

## Separation of Concerns

UPIE strictly separates three distinct concerns that MUST NOT be conflated:
1. **Merchant Consent (`consent`):** Explicit commercial/legal opt-in granting a Discovery Coordinator permission to query specified capabilities (`scope: ["catalog.search", "catalog.lookup"]`), with `granted_at`, `granted_by`, and revocable `status: "active" | "pending" | "revoked"`.
2. **UCP Profile Discovery (`/.well-known/ucp`):** Technical capability and endpoint advertisement verified via Authority Binding and SHA-256 profile digest (`verified_profile.profile_sha256`). UCP `/.well-known/ucp` is **not** a universal merchant directory or proof of onboarding.
3. **API Authorization (`auth`):** Transport-level credentials (`bearer_token`, OAuth2 client credentials, mTLS, or HTTP Message Signatures) presented on outbound `POST /catalog/search` and `POST /catalog/lookup` requests.

## Onboarding & Verification Lifecycle

1. **Registration:** Operator registers `merchant_id`, verified `domain`, and `profile_uri`.
2. **Domain & Authority Verification:** Coordinator fetches `/.well-known/ucp` via SSRF-safe HTTPS client (`security.ts`), verifies `validateAuthorityBinding`, computes `profile_sha256`, and validates against official `profile.json#/$defs/business_schema`.
3. **Consent & Scope Activation:** Merchant confirms opt-in and authorized operations (`catalog.search`, `catalog.lookup`, or `catalog.feed`).
4. **Credential Binding:** API authorization tokens (`auth.scheme`, `auth.token`) are bound per merchant and tested (`401` rejected if missing/invalid).
5. **Profile Refresh & Consent Withdrawal:** Coordinator periodically re-verifies `profile_sha256`; invoking `revokeMerchantConsent(merchant_id)` immediately transitions future queries to `skipped_unconsented` without calling the merchant endpoint.

