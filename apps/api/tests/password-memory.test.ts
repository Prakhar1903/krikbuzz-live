import argon2 from 'argon2';
import { expect, it, vi } from 'vitest';
import { hashPassword, verifyPassword } from '../src/utils/password.js';

vi.mock('argon2', () => ({
  default: { argon2id: 2, hash: vi.fn(), verify: vi.fn() },
}));

it('bounds concurrent Argon2 work across signup and login and releases failed slots', async () => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  vi.mocked(argon2.hash).mockImplementation(async () => {
    await gate;
    return 'hash';
  });
  vi.mocked(argon2.verify).mockRejectedValueOnce(new Error('invalid hash')).mockResolvedValue(true);
  const hashes = [hashPassword('a'), hashPassword('b')];
  const checks = Array.from({ length: 32 }, () => verifyPassword('hash', 'password'));
  expect(argon2.hash).toHaveBeenCalledTimes(2);
  expect(argon2.verify).not.toHaveBeenCalled();
  await expect(verifyPassword('hash', 'password')).rejects.toMatchObject({
    statusCode: 503, code: 'AUTH_BUSY',
  });
  release();
  await Promise.all(hashes);
  const results = await Promise.all(checks);
  expect(results.filter(Boolean)).toHaveLength(31);
  await expect(verifyPassword('hash', 'password')).resolves.toBe(true);
});
