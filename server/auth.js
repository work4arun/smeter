// The admin account that protects the host pages. The password is never stored, only a
// salted hash of it, in data/admin.json, which stays out of the code repository.
import path from 'node:path';
import { createHmac, randomBytes, randomInt, scrypt, timingSafeEqual } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';

const COOKIE = 'sas_admin';
const DAYS = 7;
const TRIES = 8, WINDOW_MS = 5 * 60_000; // wrong passwords allowed from one address

const hashOf = (password, salt) => new Promise((done, fail) => scrypt(password, salt, 32, (err, key) => err ? fail(err) : done(key.toString('hex'))));
const same = (a, b) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y); };

/** Saves a new admin login. Everyone signed in with the old one is signed out. */
export async function setAdmin(dir, user, password) {
  user = String(user ?? '').trim();
  if (!user) throw new Error('The username is empty.');
  if (String(password ?? '').length < 6) throw new Error('Use a password of at least 6 characters.');
  const salt = randomBytes(16).toString('hex'), file = path.join(dir, 'admin.json');
  await mkdir(dir, { recursive: true });
  await writeFile(file + '.tmp', JSON.stringify({ user, salt, hash: await hashOf(password, salt), secret: randomBytes(32).toString('hex') }), { mode: 0o600 });
  await rename(file + '.tmp', file);
}

export async function createAuth(dir, env = process.env) {
  // Read each time, so a changed password works without a restart.
  const admin = async () => JSON.parse(await readFile(path.join(dir, 'admin.json'), 'utf8'));
  const matches = async (user, password) => {
    const a = await admin(), hash = await hashOf(String(password ?? ''), a.salt);
    return same(hash, a.hash) && same(String(user ?? '').trim().toLowerCase(), a.user.toLowerCase());
  };

  let made = null; // a login created just now, to show once in the terminal
  const exists = await admin().then(() => true, err => { if (err.code === 'ENOENT') return false; throw new Error(`Could not read admin.json: ${err.message}`); });
  if (env.ADMIN_PASSWORD) {
    const user = env.ADMIN_USER || 'admin';
    if (!exists || !await matches(user, env.ADMIN_PASSWORD)) await setAdmin(dir, user, env.ADMIN_PASSWORD);
  } else if (!exists) {
    const letters = 'abcdefghjkmnpqrstuvwxyz23456789';
    made = { user: 'admin', password: Array.from({ length: 12 }, () => letters[randomInt(letters.length)]).join('') };
    await setAdmin(dir, made.user, made.password);
  }

  const wrong = new Map(); // address -> times of recent wrong passwords
  const sign = (until, secret) => createHmac('sha256', secret).update(String(until)).digest('hex');
  const cookie = (value, seconds, secure) => `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${seconds}${secure ? '; Secure' : ''}`;

  return {
    made,
    /** Returns { cookie } or { error, status }. */
    async login(user, password, address, secure) {
      const now = Date.now(), recent = (wrong.get(address) ?? []).filter(t => now - t < WINDOW_MS);
      if (recent.length >= TRIES) return { status: 429, error: 'Too many wrong passwords. Wait five minutes, then try again.' };
      wrong.set(address, [...recent, now]); // counted first, so many tries at once cannot slip through
      if (wrong.size > 5000) wrong.delete(wrong.keys().next().value);
      if (!await matches(user, password)) return { status: 401, error: 'The username or password is wrong.' };
      wrong.delete(address);
      const until = now + DAYS * 86_400_000;
      return { cookie: cookie(`${until}.${sign(until, (await admin()).secret)}`, DAYS * 86_400, secure) };
    },
    async signedIn(req) {
      const m = (req.headers.cookie ?? '').match(new RegExp(`(?:^|;\\s*)${COOKIE}=(\\d+)\\.([0-9a-f]{64})(?:;|$)`));
      return !!m && Number(m[1]) > Date.now() && same(m[2], sign(m[1], (await admin()).secret));
    },
    signOut: secure => cookie('', 0, secure),
  };
}
