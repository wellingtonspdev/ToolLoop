import {
  computeRequestFingerprint,
  decodeLoanCursor,
  decodeToolCursor,
  encodeLoanCursor,
  encodeToolCursor,
  ErrorCode,
  InvalidCursorError,
  isValidIdempotencyKey,
  LoanStatus,
  OUTBOX_EVENT_VERSION,
  OutboxEventType,
  OutboxStatus,
  UserRole,
} from '@toolloop/contracts';

describe('@toolloop/contracts', () => {
  describe('domain constants', () => {
    it('exports expected domain enums and event version', () => {
      expect(UserRole.MEMBER).toBe('MEMBER');
      expect(UserRole.OPERATOR).toBe('OPERATOR');
      expect(LoanStatus.RESERVED).toBe('RESERVED');
      expect(LoanStatus.CHECKED_OUT).toBe('CHECKED_OUT');
      expect(LoanStatus.RETURNED).toBe('RETURNED');
      expect(LoanStatus.CANCELED).toBe('CANCELED');
      expect(OutboxEventType.LOAN_CHECKED_OUT).toBe('loan.checked_out');
      expect(OutboxEventType.LOAN_RETURNED).toBe('loan.returned');
      expect(OutboxStatus.DEAD).toBe('DEAD');
      expect(ErrorCode.IDEMPOTENCY_KEY_REUSED).toBe('IDEMPOTENCY_KEY_REUSED');
      expect(OUTBOX_EVENT_VERSION).toBe(1);
    });
  });

  describe('computeRequestFingerprint', () => {
    it('returns a 64-char hex SHA-256 hash invariant to object key order', () => {
      const a = computeRequestFingerprint('post', '/v1/loans', {
        toolId: '11111111-1111-4111-8111-111111111111',
        meta: { b: 2, a: 1 },
      });
      const b = computeRequestFingerprint('POST', '/v1/loans', {
        meta: { a: 1, b: 2 },
        toolId: '11111111-1111-4111-8111-111111111111',
      });

      expect(a).toMatch(/^[a-f0-9]{64}$/);
      expect(a).toBe(b);
    });

    it('normalizes undefined, null, and empty object bodies identically for bodyless routes', () => {
      const withUndefined = computeRequestFingerprint(
        'POST',
        '/v1/loans/11111111-1111-4111-8111-111111111111/return',
        undefined,
      );
      const withEmptyObject = computeRequestFingerprint(
        'POST',
        '/v1/loans/11111111-1111-4111-8111-111111111111/return',
        {},
      );
      const withNull = computeRequestFingerprint(
        'POST',
        '/v1/loans/11111111-1111-4111-8111-111111111111/return',
        null,
      );

      expect(withUndefined).toBe(withEmptyObject);
      expect(withUndefined).toBe(withNull);
    });

    it('produces distinct hashes for different paths, methods, or payloads', () => {
      const base = computeRequestFingerprint('POST', '/v1/loans', {
        toolId: '11111111-1111-4111-8111-111111111111',
      });
      const otherTool = computeRequestFingerprint('POST', '/v1/loans', {
        toolId: '22222222-2222-4222-8222-222222222222',
      });
      const otherPath = computeRequestFingerprint(
        'POST',
        '/v1/loans/11111111-1111-4111-8111-111111111111/pickup',
        {},
      );
      const otherMethod = computeRequestFingerprint('PUT', '/v1/loans', {
        toolId: '11111111-1111-4111-8111-111111111111',
      });

      expect(base).not.toBe(otherTool);
      expect(base).not.toBe(otherPath);
      expect(base).not.toBe(otherMethod);
    });
  });

  describe('isValidIdempotencyKey', () => {
    it('accepts printable ASCII keys between 1 and 128 characters', () => {
      expect(isValidIdempotencyKey('a')).toBe(true);
      expect(isValidIdempotencyKey('demo-res-1')).toBe(true);
      expect(isValidIdempotencyKey('550e8400-e29b-41d4-a716-446655440000')).toBe(true);
      expect(isValidIdempotencyKey('x'.repeat(128))).toBe(true);
    });

    it('rejects empty, oversized, whitespace, control, or non-ASCII keys', () => {
      expect(isValidIdempotencyKey('')).toBe(false);
      expect(isValidIdempotencyKey('x'.repeat(129))).toBe(false);
      expect(isValidIdempotencyKey('key with space')).toBe(false);
      expect(isValidIdempotencyKey('key\nline')).toBe(false);
      expect(isValidIdempotencyKey('chave-ação')).toBe(false);
    });
  });

  describe('opaque Base64URL cursors', () => {
    const validId = '550e8400-e29b-41d4-a716-446655440000';

    it('round-trips tool cursors', () => {
      const encoded = encodeToolCursor({ tag: 'FUR-001', id: validId });
      expect(encoded).not.toContain('+');
      expect(encoded).not.toContain('/');
      expect(encoded).not.toContain('=');
      expect(decodeToolCursor(encoded)).toEqual({ tag: 'FUR-001', id: validId });
    });

    it('round-trips loan cursors', () => {
      const createdAt = '2026-12-17T12:00:00.000Z';
      const encoded = encodeLoanCursor({ createdAt, id: validId });
      expect(decodeLoanCursor(encoded)).toEqual({ createdAt, id: validId });
    });

    it('rejects malformed or incomplete cursors with InvalidCursorError', () => {
      expect(() => decodeToolCursor('not-valid-base64!!!')).toThrow(InvalidCursorError);
      expect(() => decodeToolCursor(Buffer.from('{"tag":"FUR-001"}').toString('base64url'))).toThrow(
        InvalidCursorError,
      );
      expect(() =>
        decodeToolCursor(Buffer.from('{"tag":"FUR-001","id":"not-a-uuid"}').toString('base64url')),
      ).toThrow(InvalidCursorError);

      expect(() =>
        decodeLoanCursor(Buffer.from('{"createdAt":"invalid-date","id":"' + validId + '"}').toString('base64url')),
      ).toThrow(InvalidCursorError);
      expect(() => decodeLoanCursor(Buffer.from('{"id":"' + validId + '"}').toString('base64url'))).toThrow(
        InvalidCursorError,
      );
    });
  });
});
