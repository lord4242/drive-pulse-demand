import { env, createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { describe, it, expect } from 'vitest';
import worker from '../src/index';

const IncomingRequest = Request<unknown, IncomingRequestCfProperties>;

describe('DRIVE PULSE Demand API', () => {
  it('returns health status and checks the D1 binding', async () => {
    const request = new IncomingRequest('http://example.com/health');
    const ctx = createExecutionContext();
    const response = await worker.fetch(request, env, ctx);
    await waitOnExecutionContext(ctx);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      service: 'DRIVE PULSE Demand API',
      status: 'ok',
      database: 'connected',
    });
  });

  it('rejects observations without explicit consent', async () => {
    const request = new IncomingRequest('http://example.com/api/v1/observations', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        driverId: 'test-driver-install-id',
        eventType: 'trip_start',
        latitude: 41.0082,
        longitude: 28.9784,
      }),
    });
    const ctx = createExecutionContext();
    const response = await worker.fetch(request, env, ctx);
    await waitOnExecutionContext(ctx);
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({
      error: 'explicit_data_sharing_consent_required',
    });
  });

  it('rejects movement samples without explicit consent', async () => {
    const request = new IncomingRequest('http://example.com/api/v1/movement', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        driverId: 'test-driver-install-id',
        latitude: 41.0082,
        longitude: 28.9784,
      }),
    });
    const ctx = createExecutionContext();
    const response = await worker.fetch(request, env, ctx);
    await waitOnExecutionContext(ctx);
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({
      error: 'explicit_movement_consent_required',
    });
  });
  it('stores consented movement only as a rounded grid cell and enforces sampling interval', async () => {
    await env.DB.prepare(`
      CREATE TABLE IF NOT EXISTS movement_samples (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        participant_hash TEXT NOT NULL,
        cell_id TEXT NOT NULL,
        center_lat REAL NOT NULL,
        center_lon REAL NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      )
    `).run();
    await env.DB.prepare('DELETE FROM movement_samples').run();

    const payload = {
      consent: true,
      driverId: 'test-install-id-0123456789abcdef',
      latitude: 41.0082,
      longitude: 28.9784,
    };
    const first = await worker.fetch(
      new IncomingRequest('http://example.com/api/v1/movement', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }),
      env,
      createExecutionContext(),
    );
    expect(first.status).toBe(201);
    expect(await first.json()).toMatchObject({
      ok: true,
      stored: true,
      gridMetersApprox: 500,
    });

    const row = await env.DB.prepare(
      'SELECT participant_hash, cell_id, center_lat, center_lon FROM movement_samples LIMIT 1',
    ).first<{
      participant_hash: string;
      cell_id: string;
      center_lat: number;
      center_lon: number;
    }>();
    expect(row).not.toBeNull();
    expect(row?.participant_hash).not.toBe(payload.driverId);
    expect(row?.participant_hash).toHaveLength(64);
    expect(row?.center_lat).toBe(41.0075);
    expect(row?.center_lon).toBe(28.9775);

    const duplicate = await worker.fetch(
      new IncomingRequest('http://example.com/api/v1/movement', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }),
      env,
      createExecutionContext(),
    );
    expect(duplicate.status).toBe(200);
    expect(await duplicate.json()).toMatchObject({
      ok: true,
      stored: false,
      reason: 'sampling_interval',
    });
    const count = await env.DB.prepare(
      'SELECT COUNT(*) AS n FROM movement_samples',
    ).first<{ n: number }>();
    expect(count?.n).toBe(1);
  });

  it('aggregates distinct drivers and applies a six-hour half-life', async () => {
    await env.DB.prepare(`
      CREATE TABLE IF NOT EXISTS movement_samples (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        participant_hash TEXT NOT NULL,
        cell_id TEXT NOT NULL,
        center_lat REAL NOT NULL,
        center_lon REAL NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      )
    `).run();
    await env.DB.prepare('DELETE FROM movement_samples').run();

    for (let i = 0; i < 3; i++) {
      await env.DB.prepare(
        "INSERT INTO movement_samples (participant_hash, cell_id, center_lat, center_lon, created_at) VALUES (?, '41.005:28.975', 41.0075, 28.9775, datetime('now', '-12 hours'))"
      ).bind(`old-driver-${i}`).run();
      await env.DB.prepare(
        "INSERT INTO movement_samples (participant_hash, cell_id, center_lat, center_lon, created_at) VALUES (?, '41.005:28.975', 41.0075, 28.9775, datetime('now'))"
      ).bind(`new-driver-${i}`).run();
    }

    const response = await worker.fetch(
      new IncomingRequest('http://example.com/api/v1/heatmap?hours=24'),
      env,
      createExecutionContext(),
    );
    expect(response.status).toBe(200);
    const body = await response.json() as {
      decayHalfLifeHours: number;
      cells: Array<{ drivers: number; observations: number; weighted_drivers: number }>;
    };
    expect(body.decayHalfLifeHours).toBe(6);
    expect(body.cells).toHaveLength(1);
    expect(body.cells[0].drivers).toBe(6);
    expect(body.cells[0].observations).toBe(6);
    expect(body.cells[0].weighted_drivers).toBe(3.75);
  });

  it('does not reveal a cell with fewer than three distinct contributors', async () => {
    await env.DB.prepare(`
      CREATE TABLE IF NOT EXISTS movement_samples (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        participant_hash TEXT NOT NULL,
        cell_id TEXT NOT NULL,
        center_lat REAL NOT NULL,
        center_lon REAL NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      )
    `).run();
    await env.DB.prepare('DELETE FROM movement_samples').run();

    for (let i = 0; i < 2; i++) {
      await env.DB.prepare(
        "INSERT INTO movement_samples (participant_hash, cell_id, center_lat, center_lon, created_at) VALUES (?, '41.005:28.975', 41.0075, 28.9775, datetime('now'))"
      ).bind(`few-driver-${i}`).run();
    }

    const response = await worker.fetch(
      new IncomingRequest('http://example.com/api/v1/heatmap?hours=24'),
      env,
      createExecutionContext(),
    );
    const body = await response.json() as { cells: unknown[] };
    expect(body.cells).toHaveLength(0);
  });

});
