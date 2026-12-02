# 17 — Production Readiness & Operational Controls

| Control Area | Prototype Status (`implementation/`) | Required for Production |
|---|---|---|
| **Authentication** | Per-merchant `bearer_token` header forwarding + `401` conformance test (`T016`) | OAuth2 client credentials / mTLS / RFC 9421 HTTP Message Signatures with KMS-backed secrets |
| **DNS & SSRF** | `safeFetchJson` blocks RFC 6890 IPv4/IPv6 (canonicalised, incl. mapped/NAT64/6to4), pins the socket to the validated IP, blocks `3xx` redirects, and caps body size while streaming (`T011`, `T018`–`T020`) | Egress proxy/firewall as defence in depth; outbound mTLS where merchants support it |
| **Rate Limits & Quotas** | Per-merchant sliding-window rate limiter (`max_requests_per_minute`) | Distributed Redis rate-limit counters + HTTP `429 Retry-After` backoff |
| **Timeouts & Circuit Breakers** | Independent `perMerchantTimeoutMs` + consecutive-failure circuit breaker (`T007`, `T016`) | Configurable per-merchant SLOs + async health probe recovery |
| **Caching vs. Live Offers** | Discovery timestamps `observed_at` + live `POST /catalog/lookup` `revalidateOffer` (`T009`) | Separate long-lived capability cache (`catalog.feed`) from short-TTL/live price & stock checks |
| **Privacy** | `minimizeOutboundContext` strips PII before merchant calls (`T017`) | Formal GDPR/CCPA retention policies & log redaction |
| **Audit & Monitoring** | `audit_log[]` & `source_statuses[]` returned per query | OpenTelemetry traces, merchant error/latency dashboards, and persistent audit store |

