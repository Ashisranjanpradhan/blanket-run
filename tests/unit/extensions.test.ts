import { describe, it, expect, vi, afterEach } from 'vitest';
import { order, plan, type Visit } from '../../apps/web/src/screens/planning';
import { forecast } from '../../apps/web/src/screens/forecast';
import { messages } from '../../amplify/functions/notify/handler';
import { classify } from '../../amplify/functions/operations/assistant';
import { BedrockRuntimeClient } from '@aws-sdk/client-bedrock-runtime';
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
const start: Visit = { lat: 28, lng: 77, name: 'North', point: true };
const stops = [
  start,
  { ...start, point: false, name: 'Delivery', requires: 0 },
  { ...start, name: 'Other' },
];
describe('Trip planning', () => {
  it('preserves custody even if a delivery would otherwise be closer', () => {
    const r = order(
      stops,
      [
        [0, 4, 3],
        [7, 0, 1],
        [8, 12, 0],
        [1, 0, 2],
      ],
      0,
    );
    expect(r.indices).toEqual([0, 1, 2]);
    expect(r.cost).toBe(6);
  });
  it('rejects missed pickup deadlines', () => {
    expect(() => order([{ ...start, due: 1000 }], [[0], [2]], 0)).toThrow(/deadline/);
  });
  it('uses driving seconds and longitude/latitude in the provider request', async () => {
    const f = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({
          durations: [
            [0, 120],
            [120, 0],
          ],
        }),
      )
      .mockResolvedValueOnce(
        Response.json({
          routes: [
            {
              geometry: {
                coordinates: [
                  [77, 28],
                  [77, 29],
                ],
              },
            },
          ],
        }),
      );
    vi.stubGlobal('fetch', f);
    const r = await plan([start], { lat: 29, lng: 77 }, 0, 'https://example.test');
    expect(r.minutes).toBe(2);
    expect(r.geometry?.[0]).toEqual([28, 77]);
    expect(f.mock.calls[0][0]).toContain('77,28;77,29');
  });
  it('reports routing failure and keeps local mode available', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('error', { status: 503 })));
    await expect(plan([start], start, 0, 'https://example.test')).rejects.toThrow(/unavailable/);
    expect((await plan([start], start, 0)).minutes).toBe(0);
  });
});
it('projects positive request increments and subtracts shelf stock', () => {
  const e = {
    action: 'REQUEST',
    before: { openQty: 3 },
    after: { category: 'blanket', size: 'M', openQty: 11 },
  };
  const r = forecast(
    {
      requests: [{ category: 'blanket', size: 'M', openQty: 11, reservedQty: 4 }],
      stock: [{ category: 'blanket', size: 'M', status: 'AVAILABLE', qty: 5 }],
    } as Parameters<typeof forecast>[0],
    [e] as Parameters<typeof forecast>[1],
    14,
  );
  expect(r[0]).toMatchObject({ open: 7, expected: 4, gap: 6 });
});
it('ignores non-inbox events and does not publish private details', () => {
  const item = { PK: { S: 'INBOX#staff' }, message: { S: 'private name' } };
  const result = messages(
    {
      Records: [
        { eventName: 'INSERT', dynamodb: { NewImage: item } },
        { eventName: 'MODIFY', dynamodb: { NewImage: item } },
        { eventName: 'INSERT', dynamodb: { NewImage: { PK: { S: 'INBOX#other' } } } },
      ],
    },
    { staff: 'test' },
  );
  expect(result).toHaveLength(1);
  expect(JSON.stringify(result)).not.toContain('private name');
});
it('limits model output to recognized read-only intents', async () => {
  vi.stubEnv('SAM_MODEL_ID', 'mock');
  const send = vi.spyOn(BedrockRuntimeClient.prototype, 'send');
  send
    .mockResolvedValueOnce({ output: { message: { content: [{ text: 'urgent' }] } } } as never)
    .mockResolvedValueOnce({ output: { message: { content: [{ text: 'cancel' }] } } } as never);
  expect(await classify('Help?')).toEqual({ intent: 'urgent' });
  expect(await classify('Cancel')).toEqual({ intent: 'unknown' });
});
