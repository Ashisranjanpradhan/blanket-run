import type { APIGatewayProxyEventV2, APIGatewayProxyResultV2 } from 'aws-lambda';
import { HttpError } from './errors';

export type UserRole = 'admin' | 'coordinator' | 'volunteer';

export interface AuthContext {
  userId: string;
  email?: string;
  groups: string[];
  role: UserRole;
  isAdmin: boolean;
  isCoordinator: boolean;
}

const JSON_HEADERS = {
  'Content-Type': 'application/json',
};

export function json(statusCode: number, payload: unknown): APIGatewayProxyResultV2 {
  return {
    statusCode,
    headers: JSON_HEADERS,
    body: JSON.stringify(payload),
  };
}

export function handleError(err: unknown, requestId?: string): APIGatewayProxyResultV2 {
  if (err instanceof HttpError) {
    return json(err.statusCode, {
      error: err.message,
      code: err.code,
      ...(err.details ?? {}),
      requestId,
    });
  }
  console.error(JSON.stringify({ level: 'error', requestId, err: String(err) }));
  return json(500, { error: 'Internal server error', code: 'INTERNAL_ERROR', requestId });
}

/**
 * Extracts Cognito JWT claims attached by API Gateway v2 JWT Authorizer.
 * Returns null if the route was called unauthenticated (e.g., public read routes).
 */
export function getOptionalAuth(event: APIGatewayProxyEventV2): AuthContext | null {
  const authorizer = (
    event.requestContext as unknown as {
      authorizer?: { jwt?: { claims?: Record<string, unknown> } };
    }
  )?.authorizer;

  const claims = authorizer?.jwt?.claims;
  if (!claims || typeof claims.sub !== 'string' || !claims.sub) {
    return null;
  }

  const rawGroups = claims['cognito:groups'];
  let groups: string[] = [];
  if (Array.isArray(rawGroups)) {
    groups = rawGroups.map(String);
  } else if (typeof rawGroups === 'string' && rawGroups.trim()) {
    groups = rawGroups
      .replace(/^\[|\]$/g, '')
      .split(/[,\s]+/)
      .map((g) => g.trim())
      .filter(Boolean);
  }

  const isAdmin = groups.includes('admin');
  const isCoordinator = isAdmin || groups.includes('coordinator');
  const role: UserRole = isAdmin ? 'admin' : isCoordinator ? 'coordinator' : 'volunteer';

  return {
    userId: claims.sub,
    email: typeof claims.email === 'string' ? claims.email : undefined,
    groups,
    role,
    isAdmin,
    isCoordinator,
  };
}

export function requireAuth(event: APIGatewayProxyEventV2): AuthContext {
  const ctx = getOptionalAuth(event);
  if (!ctx) {
    throw new HttpError(401, 'UNAUTHORIZED', 'Authentication required');
  }
  return ctx;
}

export function parseJsonBody<T>(event: APIGatewayProxyEventV2): T {
  if (!event.body) {
    return {} as T;
  }
  try {
    const raw = event.isBase64Encoded
      ? Buffer.from(event.body, 'base64').toString('utf8')
      : event.body;
    return JSON.parse(raw) as T;
  } catch {
    throw new HttpError(400, 'INVALID_JSON', 'Request body must be valid JSON');
  }
}

export function getHeader(
  event: APIGatewayProxyEventV2,
  name: string,
): string | undefined {
  const target = name.toLowerCase();
  for (const [k, v] of Object.entries(event.headers ?? {})) {
    if (k.toLowerCase() === target && v) {
      return v;
    }
  }
  return undefined;
}
