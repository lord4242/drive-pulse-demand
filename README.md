# DRIVE PULSE Demand API

Cloudflare Worker + D1 backend for opt-in, aggregated driver-movement observations.

- GET /health: Worker and D1 connectivity.
- POST /api/v1/movement: stores a coarse movement sample only with consent=true.
- GET /api/v1/heatmap?hours=24: aggregated grid cells with at least 3 distinct contributors.
- POST /api/v1/observations: separate consent-gated event observations (pickup/trip events).

Movement POST JSON:
```json
{"consent":true,"driverId":"random-install-id-minimum-16","latitude":41.0082,"longitude":28.9784}
```

The mobile app sends at most one sample per driver every 3 minutes, and the Worker enforces the same interval plus a 100-sample daily cap. Coordinates are rounded to approximately 500 m cells before storage. Raw coordinates and supplied driver ID are not stored; a SHA-256 pseudonymous identifier is used for distinct-contributor counting. Samples older than 30 days are deleted during successful writes. Cells with fewer than 3 distinct contributors in the requested time window are suppressed. The heatmap returns both the distinct-driver count and a recency-weighted driver score; each driver's latest sample in a cell decays with a 6-hour half-life, so older movement gradually contributes less to color intensity.

**Interpretation:** this heatmap represents participating drivers' movement concentration, not verified passenger requests or guaranteed customer demand. Do not describe it as confirmed passenger demand.

After deploying the Worker, apply the additive D1 schema update:
`npx wrangler d1 execute drive-pulse-demand --remote --file=schema.sql`.

The mobile app requires explicit, optional consent before movement upload. Users can turn sharing off in Settings. Before public release add stronger server-side abuse protection/authentication, monitoring, deletion/withdrawal support, and a reviewed privacy notice. A client-generated ID is pseudonymous, not proof of one unique human driver.
