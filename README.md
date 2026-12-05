# DRIVE PULSE Demand API

Cloudflare Worker + D1 backend for opt-in aggregated demand observations.

- GET /health: Worker and D1 connectivity.
- POST /api/v1/observations: stores an observation only with consent=true.
- GET /api/v1/heatmap?hours=24: aggregated grid cells with at least 3 distinct contributors.

POST JSON:
```json
{"consent":true,"driverId":"random-install-id-minimum-16","eventType":"trip_start","latitude":41.0082,"longitude":28.9784}
```
Allowed eventType: pickup_request, accepted_call, trip_start.

Coordinates are rounded to approximately 500 m cells before storage. The raw coordinates and supplied driver ID are not stored; a SHA-256 pseudonymous identifier is used for distinct-contributor counting. Records older than 30 days are deleted during successful writes. Cells with fewer than 3 contributors are suppressed.

Apply schema after deploy: `npx wrangler d1 execute drive-pulse-demand --remote --file=schema.sql`.

The mobile app must explain the purpose and obtain explicit, optional data-sharing consent before upload. Do not silently upload background GPS. Before public release add authentication, abuse protection, monitoring, deletion/withdrawal support, and reviewed privacy notice. A client-generated ID is pseudonymous, not proof of one unique human driver.
