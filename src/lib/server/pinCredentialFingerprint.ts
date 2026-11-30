import { createHash } from 'node:crypto';

export function pinCredentialFingerprint(pinHash: string): string {
  return createHash('sha256').update(pinHash).digest('hex');
}
