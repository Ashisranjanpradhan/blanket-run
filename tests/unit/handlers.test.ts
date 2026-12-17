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
