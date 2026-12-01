# Local Deployment

The TypeScript proof-of-concept runs standalone in-process (no external database required) for conformance testing and demo execution:

```bash
cd implementation
npm install
npm run typecheck
npm run validate:schemas
npm test
npm run eval
npm run demo
```

An optional PostgreSQL + `pgvector` container definition is provided in `docker-compose.yml` for future persistent merchant-fixture storage and optional candidate retrieval experiments (never authoritative for functional equivalence).

