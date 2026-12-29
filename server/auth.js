// The admin account that protects the host pages. The password is never stored, only a
// salted hash of it, in admin.json next to the saved events, which stays out of the code repository.
import path from 'node:path';
import { createHmac, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';

const COOKIE = 'sas_admin';
const DAYS = 7;
const TRIES = 8, WINDOW_MS = 5 * 60_000; // wrong passwords allowed from one address

const hashOf = (password, salt) => new Promise((done, fail) => scrypt(password, salt, 32, (err, key) => err ? fail(err) : done(key.toString('hex'))));
const same = (a, b) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y); };

async function record(user, password) {
  user = String(user ?? '').trim();
  if (!user) throw new Error('Choose a username.');
  if (user.length > 64) throw new Error('Use a shorter username.');
  password = String(password ?? '');
  if (password.length < 6) throw new Error('Use a password of at least 6 characters.');
  const salt = randomBytes(16).toString('hex');
  return JSON.stringify({ user, salt, hash: await hashOf(password, salt), secret: randomBytes(32).toString('hex') });
}

/** Saves a new admin login over any old one. Everyone signed in with the old one is signed out. */
export async function setAdmin(dir, user, password) {
  const file = path.join(dir, 'admin.json'), text = await record(user, password);
  await mkdir(dir, { recursive: true });
  await writeFile(file + '.tmp', text, { mode: 0o600 });
  await rename(file + '.tmp', file);
}

/** base is the path the app lives under, such as /meter, so that its cookie stays there. */
export async function createAuth(dir, env = process.env, base = '') {
  const file = path.join(dir, 'admin.json');
  // Read each time, so a changed password works without a restart. null: no login has been created yet.
  // Any other problem with the file is an error, so a damaged file never reopens the setup page.
  const admin = async () => {
    let text;
    try { text = await readFile(file, 'utf8'); } catch (err) { if (err.code === 'ENOENT') return null; throw err; }
    return JSON.parse(text);
  };
  const matches = async (user, password) => {
    const a = await admin();
    if (!a) return false;
    return same(await hashOf(String(password ?? ''), a.salt), a.hash) && same(String(user ?? '').trim().toLowerCase(), a.user.toLowerCase());
  };
  await admin(); // stop now if the file cannot be read
  if (env.ADMIN_PASSWORD && !await matches(env.ADMIN_USER || 'admin', env.ADMIN_PASSWORD)) await setAdmin(dir, env.ADMIN_USER || 'admin', env.ADMIN_PASSWORD);

  const wrong = new Map(); // address -> times of recent wrong passwords
  const sign = (until, secret) => createHmac('sha256', secret).update(String(until)).digest('hex');
  const cookie = (value, seconds, secure) => `${COOKIE}=${value}; Path=${base || '/'}; HttpOnly; SameSite=Strict; Max-Age=${seconds}${secure ? '; Secure' : ''}`;

  const session = async secure => { const until = Date.now() + DAYS * 86_400_000; return cookie(`${until}.${sign(until, (await admin()).secret)}`, DAYS * 86_400, secure); };

  return {
    needsSetup: async () => !await admin(),
    /** Creates the first admin login. Works once: after that the file exists and this is refused. */
    async setup(user, password, secure) {
      const closed = { status: 409, error: 'The admin login has already been created. Reload this page to sign in.' };
      if (await admin()) return closed;
      let text;
      try { text = await record(user, password); } catch (err) { return { status: 400, error: err.message }; }
      try { await writeFile(file, text, { mode: 0o600, flag: 'wx' }); } // wx: if two people press at once, only one wins
      catch (err) { if (err.code === 'EEXIST') return closed; throw err; }
      return { cookie: await session(secure) };
    },
    /** Returns { cookie } or { error, status }. */
    async login(user, password, address, secure) {
      const now = Date.now(), recent = (wrong.get(address) ?? []).filter(t => now - t < WINDOW_MS);
      if (recent.length >= TRIES) return { status: 429, error: 'Too many wrong passwords. Wait five minutes, then try again.' };
      wrong.set(address, [...recent, now]); // counted first, so many tries at once cannot slip through
      if (wrong.size > 5000) wrong.delete(wrong.keys().next().value);
      if (!await matches(user, password)) return { status: 401, error: 'The username or password is wrong.' };
      wrong.delete(address);
      return { cookie: await session(secure) };
    },
    async signedIn(req) {
      const m = (req.headers.cookie ?? '').match(new RegExp(`(?:^|;\\s*)${COOKIE}=(\\d+)\\.([0-9a-f]{64})(?:;|$)`));
      const a = m && Number(m[1]) > Date.now() && await admin();
      return !!a && same(m[2], sign(m[1], a.secret));
    },
    signOut: secure => cookie('', 0, secure),
  };
}
