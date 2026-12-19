export class HttpError extends Error {
  readonly statusCode: number;
  readonly code: string;
  readonly details?: Record<string, unknown>;

  constructor(
    statusCode: number,
    code: string,
    message: string,
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'HttpError';
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

export function isConditionalCheckFailed(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const name = (err as { name?: string }).name;
  return (
    name === 'ConditionalCheckFailedException' ||
    name === 'TransactionCanceledException'
  );
}

export function isTransactionConditionFailure(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const record = err as {
    name?: string;
    CancellationReasons?: Array<{ Code?: string }>;
  };
  if (record.name === 'ConditionalCheckFailedException') return true;
  if (record.name !== 'TransactionCanceledException') return false;
  return (
    record.CancellationReasons?.some(
      (r) => r.Code === 'ConditionalCheckFailed',
    ) ?? true
  );
}
