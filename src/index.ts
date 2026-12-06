interface Env { DB: D1Database; }

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
  "Cache-Control": "no-store",
};
const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { ...CORS, "Content-Type": "application/json; charset=utf-8" } });

function cellFor(lat: number, lon: number) {
  const size = 0.005;
  const south = Math.floor(lat / size) * size;
  const west = Math.floor(lon / size) * size;
  return {
    id: `${south.toFixed(3)}:${west.toFixed(3)}`,
    lat: Number((south + size / 2).toFixed(5)),
    lon: Number((west + size / 2).toFixed(5)),
  };
}
async function hashId(id: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(id));
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("");
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
    if (url.pathname === "/" || url.pathname === "/health") {
      try {
        await env.DB.prepare("SELECT 1").first();
        return json({ service: "DRIVE PULSE Demand API", status: "ok", database: "connected", version: 1 });
      } catch {
        return json({ service: "DRIVE PULSE Demand API", status: "error", database: "unavailable" }, 503);
      }
    }

    if (url.pathname === "/api/v1/observations" && request.method === "POST") {
      let body: any;
      try { body = await request.json(); } catch { return json({ error: "invalid_json" }, 400); }
      if (body?.consent !== true) return json({ error: "explicit_data_sharing_consent_required" }, 403);
      const driverId = typeof body.driverId === "string" ? body.driverId.trim() : "";
      const eventType = body.eventType;
      const lat = body.latitude;
      const lon = body.longitude;
      const allowed = ["pickup_request", "accepted_call", "trip_start"];
      if (driverId.length < 16 || driverId.length > 128) return json({ error: "invalid_pseudonymous_driver_id" }, 400);
      if (!allowed.includes(eventType)) return json({ error: "invalid_event_type" }, 400);
      if (typeof lat !== "number" || !Number.isFinite(lat) || typeof lon !== "number" || !Number.isFinite(lon)) return json({ error: "invalid_coordinates" }, 400);
      // Broad Istanbul service boundary; only rounded grid coordinates are retained.
      if (lat < 40.0 || lat > 42.0 || lon < 27.0 || lon > 30.0) return json({ error: "outside_supported_area" }, 400);
      try {
        const pid = await hashId(driverId);
        const recent = await env.DB.prepare("SELECT COUNT(*) AS n FROM observations WHERE participant_hash = ? AND created_at >= datetime('now', '-1 day')").bind(pid).first<{n:number}>();
        if ((recent?.n ?? 0) >= 50) return json({ error: "daily_limit_reached" }, 429);
        const cell = cellFor(lat, lon);
        await env.DB.prepare("INSERT INTO observations (participant_hash, cell_id, center_lat, center_lon, event_type, created_at) VALUES (?, ?, ?, ?, ?, datetime('now'))")
          .bind(pid, cell.id, cell.lat, cell.lon, eventType).run();
        await env.DB.prepare("DELETE FROM observations WHERE created_at < datetime('now', '-30 days')").run();
        return json({ ok: true, stored: "approximate_grid_cell", gridMetersApprox: 500 }, 201);
      } catch {
        return json({ error: "database_write_failed" }, 503);
      }
    }


    if (url.pathname === "/api/v1/movement" && request.method === "POST") {
      let body: any;
      try { body = await request.json(); } catch { return json({ error: "invalid_json" }, 400); }
      if (body?.consent !== true) return json({ error: "explicit_movement_consent_required" }, 403);
      const driverId = typeof body.driverId === "string" ? body.driverId.trim() : "";
      const lat = body.latitude;
      const lon = body.longitude;
      if (driverId.length < 16 || driverId.length > 128) return json({ error: "invalid_pseudonymous_driver_id" }, 400);
      if (typeof lat !== "number" || !Number.isFinite(lat) || typeof lon !== "number" || !Number.isFinite(lon)) return json({ error: "invalid_coordinates" }, 400);
      if (lat < 40.0 || lat > 42.0 || lon < 27.0 || lon > 30.0) return json({ error: "outside_supported_area" }, 400);
      try {
        const pid = await hashId(driverId);
        const recent = await env.DB.prepare("SELECT COUNT(*) AS n FROM movement_samples WHERE participant_hash = ? AND created_at >= datetime('now', '-3 minutes')").bind(pid).first<{n:number}>();
        if ((recent?.n ?? 0) > 0) return json({ ok: true, stored: false, reason: "sampling_interval" });
        const daily = await env.DB.prepare("SELECT COUNT(*) AS n FROM movement_samples WHERE participant_hash = ? AND created_at >= datetime('now', '-1 day')").bind(pid).first<{n:number}>();
        if ((daily?.n ?? 0) >= 100) return json({ error: "daily_limit_reached" }, 429);
        const cell = cellFor(lat, lon);
        await env.DB.prepare("INSERT INTO movement_samples (participant_hash, cell_id, center_lat, center_lon, created_at) VALUES (?, ?, ?, ?, datetime('now'))")
          .bind(pid, cell.id, cell.lat, cell.lon).run();
        await env.DB.prepare("DELETE FROM movement_samples WHERE created_at < datetime('now', '-30 days')").run();
        return json({ ok: true, stored: true, gridMetersApprox: 500 }, 201);
      } catch {
        return json({ error: "database_write_failed" }, 503);
      }
    }

    if (url.pathname === "/api/v1/heatmap" && request.method === "GET") {
      const hours = Math.min(168, Math.max(1, Number(url.searchParams.get("hours")) || 24));
      try {
        const rows = await env.DB.prepare(
          `WITH latest_per_driver AS (
             SELECT
               cell_id,
               MAX(center_lat) AS latitude,
               MAX(center_lon) AS longitude,
               participant_hash,
               COUNT(*) AS samples,
               MAX(created_at) AS last_seen,
               (julianday('now') - julianday(MAX(created_at))) * 24.0 AS age_hours
             FROM movement_samples
             WHERE created_at >= datetime('now', ?)
             GROUP BY cell_id, participant_hash
           )
           SELECT
             cell_id,
             latitude,
             longitude,
             COUNT(*) AS drivers,
             SUM(samples) AS observations,
             ROUND(SUM(
               CASE
                 WHEN age_hours < 6 THEN 1.0 - (age_hours * 0.5 / 6.0)
                 WHEN age_hours < 12 THEN 0.5 - ((age_hours - 6.0) * 0.25 / 6.0)
                 WHEN age_hours < 18 THEN 0.25 - ((age_hours - 12.0) * 0.125 / 6.0)
                 WHEN age_hours < 24 THEN 0.125 - ((age_hours - 18.0) * 0.125 / 6.0)
                 ELSE 0.0
               END
             ), 2) AS weighted_drivers,
             MAX(last_seen) AS last_seen
           FROM latest_per_driver
           GROUP BY cell_id
           HAVING COUNT(*) >= 3
           ORDER BY weighted_drivers DESC
           LIMIT 1000`
        ).bind(`-${hours} hours`).all();
        return json({
          ok: true,
          source: "DRIVE_PULSE_aggregated_driver_movement",
          hours,
          minimumDriversPerCell: 3,
          decayHalfLifeHours: 6,
          cells: rows.results ?? [],
        });
      } catch {
        return json({ error: "database_read_failed" }, 503);
      }
    }
    return json({ error: "not_found" }, 404);
  },
} satisfies ExportedHandler<Env>;
