import { UnauthorizedException } from '@nestjs/common';
import { timingSafeEqual } from 'crypto';

export function assertMpesaCallbackSecret(
  configuredSecret?: string,
  providedSecret?: string,
): void {
  const expected = configuredSecret?.trim();
  const provided = providedSecret?.trim();
  if (!expected || !provided) {
    throw new UnauthorizedException('Invalid callback authentication.');
  }

  const actualBytes = Buffer.from(provided, 'utf8');
  const expectedBytes = Buffer.from(expected, 'utf8');
  if (
    actualBytes.length !== expectedBytes.length ||
    !timingSafeEqual(actualBytes, expectedBytes)
  ) {
    throw new UnauthorizedException('Invalid callback authentication.');
  }
}
