import { ErrorCode } from '@toolloop/contracts';
import { EmptyBodyPipe } from '@toolloop/api/idempotency/empty-body.pipe';
import { IdempotencyKeyPipe } from '@toolloop/api/idempotency/idempotency-key.pipe';

describe('Idempotency validation pipes (Task 7)', () => {
  describe('IdempotencyKeyPipe', () => {
    const pipe = new IdempotencyKeyPipe();

    it('accepts valid printable ASCII keys up to 128 chars', () => {
      expect(pipe.transform('demo-res-1')).toBe('demo-res-1');
      expect(pipe.transform('550e8400-e29b-41d4-a716-446655440000')).toBe(
        '550e8400-e29b-41d4-a716-446655440000',
      );
    });

    it('throws 400 IDEMPOTENCY_KEY_REQUIRED when missing or empty', () => {
      expect(() => pipe.transform(undefined)).toThrow(
        expect.objectContaining({ status: 400, code: ErrorCode.IDEMPOTENCY_KEY_REQUIRED }),
      );
      expect(() => pipe.transform('')).toThrow(
        expect.objectContaining({ status: 400, code: ErrorCode.IDEMPOTENCY_KEY_REQUIRED }),
      );
      expect(() => pipe.transform('   ')).toThrow(
        expect.objectContaining({ status: 400, code: ErrorCode.IDEMPOTENCY_KEY_REQUIRED }),
      );
    });

    it('throws 400 VALIDATION_ERROR when format is invalid or >128 chars', () => {
      expect(() => pipe.transform('bad key')).toThrow(
        expect.objectContaining({ status: 400, code: ErrorCode.VALIDATION_ERROR }),
      );
      expect(() => pipe.transform('k'.repeat(129))).toThrow(
        expect.objectContaining({ status: 400, code: ErrorCode.VALIDATION_ERROR }),
      );
      expect(() => pipe.transform('chave-ç')).toThrow(
        expect.objectContaining({ status: 400, code: ErrorCode.VALIDATION_ERROR }),
      );
    });
  });

  describe('EmptyBodyPipe', () => {
    const pipe = new EmptyBodyPipe();

    it('accepts undefined, null, or empty object and normalizes to {}', () => {
      expect(pipe.transform(undefined)).toEqual({});
      expect(pipe.transform(null)).toEqual({});
      expect(pipe.transform({})).toEqual({});
    });

    it('rejects any unexpected properties or non-object payloads with 400 VALIDATION_ERROR', () => {
      expect(() => pipe.transform({ extra: true })).toThrow(
        expect.objectContaining({ status: 400, code: ErrorCode.VALIDATION_ERROR }),
      );
      expect(() => pipe.transform(['unexpected'])).toThrow(
        expect.objectContaining({ status: 400, code: ErrorCode.VALIDATION_ERROR }),
      );
      expect(() => pipe.transform('unexpected')).toThrow(
        expect.objectContaining({ status: 400, code: ErrorCode.VALIDATION_ERROR }),
      );
    });
  });
});
