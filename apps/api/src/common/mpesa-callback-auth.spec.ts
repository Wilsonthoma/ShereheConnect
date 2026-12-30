import { UnauthorizedException } from '@nestjs/common';
import { assertMpesaCallbackSecret } from './mpesa-callback-auth';

describe('assertMpesaCallbackSecret', () => {
  it('accepts a matching configured callback secret', () => {
    expect(() =>
      assertMpesaCallbackSecret('callback-secret', 'callback-secret'),
    ).not.toThrow();
  });

  it.each([
    [undefined, 'callback-secret'],
    ['callback-secret', undefined],
    ['callback-secret', 'wrong-secret'],
  ])('rejects missing configuration or invalid credentials', (configured, provided) => {
    expect(() =>
      assertMpesaCallbackSecret(configured, provided),
    ).toThrow(UnauthorizedException);
  });
});
