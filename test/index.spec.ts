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
});
