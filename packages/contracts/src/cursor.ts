const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class InvalidCursorError extends Error {
  constructor(message = 'Invalid pagination cursor.') {
    super(message);
    this.name = 'InvalidCursorError';
  }
}

export interface ToolCursor {
  tag: string;
  id: string;
}

export interface LoanCursor {
  createdAt: string;
  id: string;
}

function encodeOpaqueCursor(payload: object): string {
  return Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
}

function decodeOpaqueCursor(cursor: string): Record<string, unknown> {
  if (!cursor || !/^[A-Za-z0-9_-]+$/.test(cursor)) {
    throw new InvalidCursorError();
  }

  try {
    const raw = Buffer.from(cursor, 'base64url').toString('utf8');
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new InvalidCursorError();
    }
    return parsed as Record<string, unknown>;
  } catch (err) {
    if (err instanceof InvalidCursorError) {
      throw err;
    }
    throw new InvalidCursorError();
  }
}

export function encodeToolCursor(cursor: ToolCursor): string {
  return encodeOpaqueCursor({ tag: cursor.tag, id: cursor.id });
}

export function decodeToolCursor(cursor: string): ToolCursor {
  const parsed = decodeOpaqueCursor(cursor);
  const { tag, id } = parsed;

  if (typeof tag !== 'string' || tag.length === 0 || typeof id !== 'string' || !UUID_PATTERN.test(id)) {
    throw new InvalidCursorError('Malformed tool pagination cursor.');
  }

  return { tag, id };
}

export function encodeLoanCursor(cursor: LoanCursor): string {
  return encodeOpaqueCursor({ createdAt: cursor.createdAt, id: cursor.id });
}

export function decodeLoanCursor(cursor: string): LoanCursor {
  const parsed = decodeOpaqueCursor(cursor);
  const { createdAt, id } = parsed;

  if (
    typeof createdAt !== 'string' ||
    Number.isNaN(Date.parse(createdAt)) ||
    typeof id !== 'string' ||
    !UUID_PATTERN.test(id)
  ) {
    throw new InvalidCursorError('Malformed loan pagination cursor.');
  }

  return { createdAt, id };
}
