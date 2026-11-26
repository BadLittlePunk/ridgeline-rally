// Supporter codes. A code is RR-XXXX-XXXX-XXXX: 6 random characters plus 6 characters of an HMAC
// made with SUPPORTER_SECRET, so only someone who knows the secret can make valid codes and the
// server can check them without keeping a list.
import crypto from 'node:crypto';

const ALPHA = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no 0/O, 1/I/L

function sig(secret, payload) {
  const mac = crypto.createHmac('sha256', secret).update(payload).digest();
  let out = '';
  for (let i = 0; i < 6; i++) out += ALPHA[mac[i] % ALPHA.length];
  return out;
}

export function makeCode(secret) {
  const bytes = crypto.randomBytes(6);
  let payload = '';
  for (const b of bytes) payload += ALPHA[b % ALPHA.length];
  const s = payload + sig(secret, payload);
  return `RR-${s.slice(0, 4)}-${s.slice(4, 8)}-${s.slice(8, 12)}`;
}

/** Normalised code if genuine, otherwise null. */
export function checkCode(secret, raw) {
  const s = String(raw ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/^RR/, '');
  if (s.length !== 12 || [...s].some(c => !ALPHA.includes(c))) return null;
  const a = Buffer.from(sig(secret, s.slice(0, 6))), b = Buffer.from(s.slice(6));
  return crypto.timingSafeEqual(a, b) ? `RR-${s.slice(0, 4)}-${s.slice(4, 8)}-${s.slice(8, 12)}` : null;
}

// `node server/supporters.mjs 10` prints 10 new codes (uses SUPPORTER_SECRET from the environment)
if (process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/').split('/').pop())) {
  const secret = process.env.SUPPORTER_SECRET;
  if (!secret || secret.length < 16) {
    console.error('Set SUPPORTER_SECRET (at least 16 characters, the same value as on Render) first.');
    process.exit(1);
  }
  const n = Math.max(1, Math.min(500, Number(process.argv[2]) || 10));
  for (let i = 0; i < n; i++) console.log(makeCode(secret));
}
