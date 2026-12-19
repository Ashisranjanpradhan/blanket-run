import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { APIGatewayProxyEventV2, APIGatewayProxyStructuredResultV2 } from 'aws-lambda';

const sendMock = vi.fn();

vi.mock('@aws-sdk/client-dynamodb', () => ({
  DynamoDBClient: class DynamoDBClient {},
}));

vi.mock('@aws-sdk/lib-dynamodb', () => ({
  DynamoDBDocumentClient: {
    from: vi.fn(() => ({ send: sendMock })),
  },
  GetCommand: class GetCommand {
    constructor(public input: unknown) {}
  },
  PutCommand: class PutCommand {
    constructor(public input: unknown) {}
  },
  QueryCommand: class QueryCommand {
    constructor(public input: unknown) {}
  },
  TransactWriteCommand: class TransactWriteCommand {
    constructor(public input: unknown) {}
  },
  UpdateCommand: class UpdateCommand {
    constructor(public input: unknown) {}
  },
}));

function makeEvent(overrides: Partial<APIGatewayProxyEventV2> & { userId?: string; groups?: string[] }): APIGatewayProxyEventV2 {
  const userId = overrides.userId ?? 'vol-1';
  const groups = overrides.groups ?? ['volunteer'];
  return {
    version: '2.0',
    routeKey: 'POST /bundles/{id}/claim',
    rawPath: '/bundles/bnd-001/claim',
    rawQueryString: '',
    headers: overrides.headers ?? {},
    pathParameters: overrides.pathParameters,
    queryStringParameters: overrides.queryStringParameters,
    body: overrides.body,
    isBase64Encoded: false,
    requestContext: {
      accountId: '123',
      apiId: 'api',
      domainName: 'example.com',
      domainPrefix: 'api',
      http: {
        method: 'POST',
        path: '/bundles/bnd-001/claim',
        protocol: 'HTTP/1.1',
        sourceIp: '127.0.0.1',
        userAgent: 'vitest',
      },
      requestId: 'req-1',
      routeKey: 'POST /bundles/{id}/claim',
      stage: '$default',
      time: '',
      timeEpoch: Date.now(),
      authorizer: {
        jwt: {
          claims: {
            sub: userId,
            email: `${userId}@example.com`,
            'cognito:groups': groups,
          },
          scopes: [],
        },
      },
    } as APIGatewayProxyEventV2['requestContext'],
  };
}

describe('claimBundle handler', () => {
  beforeEach(() => {
    process.env.TABLE_NAME = 'BlanketRunTest';
    sendMock.mockReset();
  });

  it('returns 409 Conflict when DynamoDB transaction fails conditional check', async () => {
    const { handler } = await import('../../amplify/functions/claim-bundle/handler');

    sendMock
      // Idempotency lookup
      .mockResolvedValueOnce({ Item: undefined })
      // getPoint
      .mockResolvedValueOnce({ Item: { pointId: 'pt-1', leaseMinutes: 45, availableCount: 1 } })
      // getBundle
      .mockResolvedValueOnce({
        Item: {
          bundleId: 'bnd-001',
          pointId: 'pt-1',
          category: 'blanket',
          size: 'ONE_SIZE',
          condition: 'good',
          qty: 10,
          status: 'AVAILABLE',
          version: 1,
        },
      })
      // TransactWriteCommand throws TransactionCanceledException
      .mockRejectedValueOnce({
        name: 'TransactionCanceledException',
        CancellationReasons: [{ Code: 'ConditionalCheckFailed' }],
      })
      // Reload latest bundle for 409 payload
      .mockResolvedValueOnce({
        Item: {
          bundleId: 'bnd-001',
          pointId: 'pt-1',
          status: 'CLAIMED',
          version: 2,
          leaseExpiresAt: '2026-12-17T11:00:00.000Z',
        },
      })
      // Idempotency save
      .mockResolvedValueOnce({});

    const res = (await handler(
      makeEvent({
        pathParameters: { id: 'bnd-001' },
        headers: { 'Idempotency-Key': 'idem-race-1' },
        body: JSON.stringify({ pointId: 'pt-1', version: 1 }),
      }),
    )) as APIGatewayProxyStructuredResultV2;

    expect(res.statusCode).toBe(409);
    const body = JSON.parse(res.body ?? '{}');
    expect(body.error).toBe('Just taken');
    expect(body.bundle.status).toBe('CLAIMED');
  });

  it('returns cached response on Idempotency-Key retry without re-executing transaction', async () => {
    const { handler } = await import('../../amplify/functions/claim-bundle/handler');

    sendMock.mockResolvedValueOnce({
      Item: {
        statusCode: 200,
        body: { bundleId: 'bnd-001', pointId: 'pt-1', status: 'CLAIMED', version: 2 },
      },
    });

    const res = (await handler(
      makeEvent({
        pathParameters: { id: 'bnd-001' },
        headers: { 'Idempotency-Key': 'idem-retry-1' },
        body: JSON.stringify({ pointId: 'pt-1', version: 1 }),
      }),
    )) as APIGatewayProxyStructuredResultV2;

    expect(res.statusCode).toBe(200);
    expect(sendMock).toHaveBeenCalledTimes(1);
    expect(JSON.parse(res.body ?? '{}').version).toBe(2);
  });
});

describe('releaseClaim handler', () => {
  beforeEach(() => {
    process.env.TABLE_NAME = 'BlanketRunTest';
    sendMock.mockReset();
  });

  it('forbids releasing another volunteer claim unless user is a coordinator', async () => {
    const { handler } = await import('../../amplify/functions/release-claim/handler');

    sendMock.mockResolvedValueOnce({
      Item: {
        bundleId: 'bnd-001',
        pointId: 'pt-1',
        status: 'CLAIMED',
        claimedBy: 'other-vol',
        version: 2,
      },
    });

    const res = (await handler(
      makeEvent({
        userId: 'vol-2',
        groups: ['volunteer'],
        pathParameters: { bundleId: 'bnd-001' },
        body: JSON.stringify({ pointId: 'pt-1' }),
      }),
    )) as APIGatewayProxyStructuredResultV2;

    expect(res.statusCode).toBe(403);
  });
});

describe('deliverStop handler', () => {
  beforeEach(() => {
    process.env.TABLE_NAME = 'BlanketRunTest';
    sendMock.mockReset();
  });

  it('returns NEED_CHANGED warning when shelter need version changed after route creation', async () => {
    const { handler } = await import('../../amplify/functions/deliver-stop/handler');

    sendMock
      // GetCommand route
      .mockResolvedValueOnce({
        Item: {
          routeId: 'rt-1',
          volunteerId: 'vol-1',
          status: 'ACTIVE',
          stops: [
            {
              stopId: 'stop-1',
              bundleId: 'bnd-001',
              pointId: 'pt-1',
              shelterId: 'sh-1',
              shelterName: 'Old Railway Night Shelter',
              category: 'blanket',
              size: 'ONE_SIZE',
              qty: 10,
              expectedNeedVersion: 1,
              expectedOpenQty: 20,
              status: 'PENDING',
            },
          ],
        },
      })
      // getBundle
      .mockResolvedValueOnce({
        Item: {
          bundleId: 'bnd-001',
          pointId: 'pt-1',
          category: 'blanket',
          size: 'ONE_SIZE',
          condition: 'good',
          qty: 10,
          status: 'CLAIMED',
          claimedBy: 'vol-1',
          version: 2,
        },
      })
      // GetCommand need (bumped to version 2, openQty lowered to 6)
      .mockResolvedValueOnce({
        Item: {
          shelterId: 'sh-1',
          category: 'blanket',
          size: 'ONE_SIZE',
          openQty: 6,
          version: 2,
        },
      });

    const res = (await handler(
      makeEvent({
        userId: 'vol-1',
        pathParameters: { id: 'rt-1', stopId: 'stop-1' },
        body: JSON.stringify({ action: 'deliver' }),
      }),
    )) as APIGatewayProxyStructuredResultV2;

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body ?? '{}');
    expect(body.status).toBe('NEED_CHANGED');
    expect(body.currentOpenQty).toBe(6);
    expect(body.currentVersion).toBe(2);
    expect(body.warning).toContain('Deliver anyway');
  });

  it('atomically releases bundle and flags route stop in a single transaction when need is closed', async () => {
    const { handler } = await import('../../amplify/functions/deliver-stop/handler');

    sendMock
      .mockResolvedValueOnce({
        Item: {
          routeId: 'rt-2',
          volunteerId: 'vol-1',
          status: 'ACTIVE',
          stops: [
            {
              stopId: 'stop-2',
              bundleId: 'bnd-002',
              pointId: 'pt-1',
              shelterId: 'sh-1',
              shelterName: 'Old Railway Night Shelter',
              category: 'blanket',
              size: 'ONE_SIZE',
              qty: 8,
              expectedNeedVersion: 1,
              expectedOpenQty: 8,
              status: 'PENDING',
            },
          ],
        },
      })
      .mockResolvedValueOnce({
        Item: {
          bundleId: 'bnd-002',
          pointId: 'pt-1',
          category: 'blanket',
          size: 'ONE_SIZE',
          condition: 'good',
          qty: 8,
          status: 'CLAIMED',
          claimedBy: 'vol-1',
          version: 2,
        },
      })
      // Need closed (openQty: 0)
      .mockResolvedValueOnce({
        Item: {
          shelterId: 'sh-1',
          category: 'blanket',
          size: 'ONE_SIZE',
          openQty: 0,
          version: 2,
        },
      })
      // Single atomic TransactWriteCommand
      .mockResolvedValueOnce({});

    const res = (await handler(
      makeEvent({
        userId: 'vol-1',
        pathParameters: { id: 'rt-2', stopId: 'stop-2' },
        body: JSON.stringify({ action: 'deliver' }),
      }),
    )) as APIGatewayProxyStructuredResultV2;

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body ?? '{}');
    expect(body.status).toBe('NEED_CLOSED');
    // 3 reads + 1 atomic TransactWriteCommand (bundle release + point count + claim delete + event + route flag)
    expect(sendMock).toHaveBeenCalledTimes(4);
    const txInput = sendMock.mock.calls[3][0].input as { TransactItems: unknown[] };
    expect(txInput.TransactItems).toHaveLength(5);
  });
});

describe('listNeeds privacy', () => {
  beforeEach(() => {
    process.env.TABLE_NAME = 'BlanketRunTest';
    sendMock.mockReset();
  });

  it('strips shelter contact details for unauthenticated requests', async () => {
    const { handler } = await import('../../amplify/functions/list-needs/handler');

    sendMock
      .mockResolvedValueOnce({
        Items: [
          {
            shelterId: 'sh-1',
            shelterName: 'Old Railway',
            category: 'blanket',
            size: 'ONE_SIZE',
            openQty: 20,
            urgency: 'CRITICAL',
            version: 1,
            updatedAt: '2026-12-17T10:00:00.000Z',
          },
        ],
      })
      .mockResolvedValueOnce({
        Items: [
          {
            shelterId: 'sh-1',
            name: 'Old Railway',
            address: 'Platform 1',
            lat: 28.64,
            lng: 77.21,
            hours: '24/7',
            contact: 'Warden +91-98000-11101',
          },
        ],
      });

    const publicEvent = makeEvent({ pathParameters: {} });
    delete (publicEvent.requestContext as { authorizer?: unknown }).authorizer;

    const res = (await handler(publicEvent)) as APIGatewayProxyStructuredResultV2;
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body ?? '{}');
    expect(body.shelters[0].contact).toBeUndefined();
  });

  it('includes shelter contact details for signed-in volunteers', async () => {
    const { handler } = await import('../../amplify/functions/list-needs/handler');

    sendMock
      .mockResolvedValueOnce({ Items: [] })
      .mockResolvedValueOnce({
        Items: [
          {
            shelterId: 'sh-1',
            name: 'Old Railway',
            address: 'Platform 1',
            lat: 28.64,
            lng: 77.21,
            hours: '24/7',
            contact: 'Warden +91-98000-11101',
          },
        ],
      });

    const res = (await handler(makeEvent({ userId: 'vol-1' }))) as APIGatewayProxyStructuredResultV2;
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body ?? '{}');
    expect(body.shelters[0].contact).toBe('Warden +91-98000-11101');
  });
});
