import { resolveListenHost } from '@toolloop/api/common/listen-host';

describe('API listen host', () => {
  it('binds to loopback by default for a native local demo', () => {
    expect(resolveListenHost({})).toBe('127.0.0.1');
  });

  it('allows an explicit container-only bind', () => {
    expect(resolveListenHost({ HOST: '0.0.0.0' })).toBe('0.0.0.0');
  });

  it('uses loopback for blank host configuration', () => {
    expect(resolveListenHost({ HOST: ' ' })).toBe('127.0.0.1');
  });
});
