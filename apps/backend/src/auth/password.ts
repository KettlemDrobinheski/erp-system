import { argon2id, hash, verify } from 'argon2';
import { randomBytes } from 'node:crypto';

export function hashPassword(password: string) {
  return hash(password, { type: argon2id, memoryCost: 65536, timeCost: 3, parallelism: 1 });
}

let dummyHash: Promise<string> | undefined;

export async function verifyPassword(password: string, passwordHash?: string) {
  const fallback = await (dummyHash ??= hashPassword(randomBytes(32).toString('hex')));
  return verify(passwordHash ?? fallback, password);
}
