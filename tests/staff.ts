// Staff access, end to end, in one process against a throwaway database:
// first-owner setup, inviting the second operator, returning sign-in,
// password reset, removal, and every way an invitation must be refused
// (expired, cancelled, reused, wrong email). Also proves that adding a client
// or contact never creates a login.
//
//   npm run test:staff
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const dir = mkdtempSync(path.join(tmpdir(), 'lumera-staff-'));
const env = { NODE_ENV: 'development', DATABASE_URL: '', DATA_DIR: dir, TRUST_PROXY: '1', APP_URL: 'http://localhost:5173', LUME_DEMO_MODE: 'on', ANTHROPIC_API_KEY: '' };
Object.assign(process.env, env);
const ORIGIN = 'http://localhost:5173';

let passed = 0;
let failed = 0;
function check(name: string, ok: boolean, detail?: unknown) {
  if (ok) passed++;
  else failed++;
  console.log(`  ${ok ? '\x1b[32m✓' : '\x1b[31m✗'}\x1b[0m ${name}${ok ? '' : `  → ${JSON.stringify(detail)?.slice(0, 400)}`}`);
}

// First-owner setup runs from a trusted server shell before the API starts.
const setup = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', 'server/scripts/invite-owner.ts', 'sam@lumera.test'], { cwd: ROOT, env: { ...process.env, ...env }, encoding: 'utf8' });
if (setup.status !== 0) throw new Error(setup.stderr);

const { app } = await import('../server/app.ts');
const { db, schema, closeDb } = await import('../server/db/client.ts');
const { eq } = await import('drizzle-orm');

let ipSeq = 10;
class Browser {
  jar = new Map<string, string>();
  ip = `198.51.100.${ipSeq++}`;
  async req(method: string, p: string, body?: unknown, headers: Record<string, string> = {}) {
    const res = await app.request(p, {
      method,
      headers: { 'Content-Type': 'application/json', Origin: ORIGIN, 'X-Lumera-Client': '1', 'X-Forwarded-For': this.ip, Cookie: [...this.jar].map(([k, v]) => `${k}=${v}`).join('; '), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    for (const c of res.headers.getSetCookie()) {
      const [kv] = c.split(';');
      const i = kv.indexOf('=');
      const v = kv.slice(i + 1);
      if (v === '' || /max-age=0/i.test(c)) this.jar.delete(kv.slice(0, i));
      else this.jar.set(kv.slice(0, i), v);
    }
    const text = await res.text();
    let data: any = text;
    try { data = JSON.parse(text); } catch { /* not JSON */ }
    return { status: res.status, data };
  }
  get = (p: string) => this.req('GET', p);
  post = (p: string, b?: unknown, h?: Record<string, string>) => this.req('POST', p, b ?? {}, h);
  del = (p: string) => this.req('DELETE', p);
}

const outbox = async () => (await db.select().from(schema.devOutbox)).map((m) => ({ to: m.toAddress, subject: m.subject, link: m.link ?? '' }));
async function mailTo(to: string, subject: string) {
  const m = (await outbox()).reverse().find((x) => x.to === to && x.subject.includes(subject));
  if (!m) throw new Error(`No email to ${to} about "${subject}"`);
  return m;
}
const tokenFor = async (to: string) => (await mailTo(to, 'invited')).link.split('/invite/')[1];
const join = (b: Browser, name: string, email: string, password: string, inviteToken: string) =>
  b.post('/api/auth/sign-up/email', { name, email, password, inviteToken, timezone: 'America/Los_Angeles' });

try {
  console.log('First owner');
  const sam = new Browser();
  const samToken = await tokenFor('sam@lumera.test');
  check('first-owner invitation link points at the join page', (await mailTo('sam@lumera.test', 'invited')).link.startsWith(`${ORIGIN}/invite/`));
  let r = await join(sam, 'Sam', 'sam@lumera.test', 'harbor-violet-kettle-82', samToken);
  check('owner joins with name + password in one step', r.status === 200, r.data);
  r = await sam.get('/api/me');
  check('…and lands straight in Lumera Creative as owner', r.data.workspace?.name === 'Lumera Creative' && r.data.workspace.role === 'owner' && r.data.profile.onboarded, r.data);

  console.log('Second operator');
  r = await sam.post('/api/invitations', { email: 'afrid@lumera.test', role: 'admin' });
  check('owner invites Afrid as admin', r.status === 201 || r.status === 200, r.data);
  const afridToken = await tokenFor('afrid@lumera.test');
  r = await new Browser().get(`/api/invites/${afridToken}`);
  check('invitation preview shows workspace, email and role', r.data.orgName === 'Lumera Creative' && r.data.email === 'afrid@lumera.test' && r.data.role === 'admin' && r.data.status === 'open', r.data);
  const wrong = new Browser();
  r = await join(wrong, 'Not Afrid', 'someone@else.test', 'quiet-meadow-anchor-31', afridToken);
  check('wrong email cannot use the invitation', r.status === 403 && r.data.code === 'INVITATION_REQUIRED', r.data);
  const afrid = new Browser();
  r = await join(afrid, 'Afrid', 'afrid@lumera.test', 'cobalt-ridge-sparrow-47', afridToken);
  check('Afrid joins', r.status === 200, r.data);
  r = await afrid.get('/api/me');
  check('Afrid is an admin of the same workspace', r.data.workspace?.role === 'admin' && r.data.workspace.name === 'Lumera Creative', r.data.workspace);
  r = await join(new Browser(), 'Afrid', 'afrid@lumera.test', 'cobalt-ridge-sparrow-47', afridToken);
  check('a used invitation cannot be used again', r.status === 403 || r.status === 422, r.data);

  console.log('Refused invitations');
  r = await sam.post('/api/invitations', { email: 'late@lumera.test', role: 'member' });
  const lateToken = await tokenFor('late@lumera.test');
  await db.update(schema.invitations).set({ expiresAt: new Date(Date.now() - 60_000) }).where(eq(schema.invitations.email, 'late@lumera.test'));
  r = await new Browser().get(`/api/invites/${lateToken}`);
  check('expired invitation shows as expired', r.data.status === 'expired', r.data);
  r = await join(new Browser(), 'Late', 'late@lumera.test', 'amber-forest-kite-58', lateToken);
  check('expired invitation cannot create an account', r.status === 403, r.data);
  r = await sam.post('/api/invitations', { email: 'cancel@lumera.test', role: 'member' });
  const cancelToken = await tokenFor('cancel@lumera.test');
  const cancelId = (await sam.get('/api/invitations')).data.find((i: any) => i.email === 'cancel@lumera.test').id;
  r = await sam.del(`/api/invitations/${cancelId}`);
  r = await join(new Browser(), 'Cancelled', 'cancel@lumera.test', 'amber-forest-kite-58', cancelToken);
  check('revoked invitation cannot create an account', r.status === 403, r.data);
  r = await new Browser().post('/api/auth/sign-up/email', { name: 'Walk In', email: 'walkin@lumera.test', password: 'amber-forest-kite-58' });
  check('sign-up without an invitation is refused', r.status === 403, r.data);
  const users = await db.select({ email: schema.user.email }).from(schema.user);
  check('no account was created by any refused attempt', users.every((u) => ['sam@lumera.test', 'afrid@lumera.test'].includes(u.email)), users);

  console.log('Clients and contacts never get logins');
  r = await sam.post('/api/clients', { name: 'Harbor Dental', contactName: 'Dana Ruiz', contactEmail: 'dana@harbordental.test', status: 'lead' });
  check('client with a contact email added', r.status === 201, r.data);
  const clientId = r.data.id;
  r = await sam.post(`/api/clients/${clientId}/contacts`, { name: 'Lee Park', email: 'lee@harbordental.test' });
  check('second contact added', r.status === 201, r.data);
  check('no invitation was sent to either contact', !(await outbox()).some((m) => m.to.endsWith('@harbordental.test')));
  for (const email of ['dana@harbordental.test', 'lee@harbordental.test']) {
    r = await new Browser().post('/api/auth/sign-up/email', { name: 'Contact', email, password: 'amber-forest-kite-58' });
    check(`${email} cannot create a login`, r.status === 403, r.data);
    r = await new Browser().post('/api/auth/sign-up/email', { name: 'Contact', email, password: 'amber-forest-kite-58', inviteToken: afridToken });
    check(`${email} cannot borrow a staff invitation`, r.status === 403, r.data);
    r = await new Browser().post('/api/auth/sign-in/email', { email, password: 'amber-forest-kite-58' });
    check(`${email} cannot sign in`, r.status === 401 || r.status === 403, r.data);
  }

  console.log('Returning staff and password reset');
  const returning = new Browser();
  r = await returning.post('/api/auth/sign-in/email', { email: 'afrid@lumera.test', password: 'cobalt-ridge-sparrow-47' });
  check('Afrid signs back in', r.status === 200, r.data);
  r = await returning.get('/api/deals');
  check('…and can open the CRM', r.status === 200, r.status);
  r = await new Browser().post('/api/auth/sign-in/email', { email: 'afrid@lumera.test', password: 'wrong-password-123' });
  check('wrong password refused', r.status === 401, r.data);
  r = await new Browser().post('/api/auth/request-password-reset', { email: 'afrid@lumera.test', redirectTo: '/reset-password' });
  check('reset requested', r.status === 200, r.data);
  const resetLink = new URL((await mailTo('afrid@lumera.test', 'Reset')).link);
  const resetRes = await app.request(resetLink.pathname + resetLink.search, { headers: { 'X-Forwarded-For': '198.51.100.200' }, redirect: 'manual' });
  const resetToken = new URL(resetRes.headers.get('location') ?? '', ORIGIN).searchParams.get('token');
  r = await new Browser().post('/api/auth/reset-password', { newPassword: 'linen-orchard-falcon-63', token: resetToken });
  check('password reset with the emailed link', r.status === 200, r.data);
  r = await returning.get('/api/me');
  check('existing sessions end after the reset', r.status === 401, r.status);
  r = await afrid.post('/api/auth/sign-in/email', { email: 'afrid@lumera.test', password: 'linen-orchard-falcon-63' });
  check('signs in with the new password', r.status === 200, r.data);

  console.log('Removing staff access');
  const afridId = (await afrid.get('/api/me')).data.user.id;
  const orgId = (await sam.get('/api/me')).data.workspace.id;
  await db.insert(schema.mcpConnections).values({ orgId, userId: afridId, provider: 'slack', endpoint: 'https://mcp.slack.com/mcp', credential: 'sealed' });
  r = await afrid.del(`/api/members/${(await sam.get('/api/me')).data.user.id}`);
  check('an admin cannot remove the owner', r.status === 403, r.data);
  r = await sam.del(`/api/members/${afridId}`);
  check('owner removes Afrid', r.status === 200, r.data);
  r = await afrid.get('/api/me');
  check('Afrid is signed out everywhere immediately', r.status === 401, r.status);
  r = await new Browser().post('/api/auth/sign-in/email', { email: 'afrid@lumera.test', password: 'linen-orchard-falcon-63' });
  check('Afrid can no longer sign in', r.status === 403, r.data);
  const left = await db.select().from(schema.mcpConnections).where(eq(schema.mcpConnections.userId, afridId));
  check('Afrid’s saved Slack/MCP access is deleted', left.length === 0, left.length);
  r = await sam.get('/api/members');
  check('team list shows only Sam', r.data.length === 1, r.data);

  console.log('Re-inviting a former staff member');
  await sam.post('/api/invitations', { email: 'afrid@lumera.test', role: 'admin' });
  const back = await tokenFor('afrid@lumera.test');
  const rejoin = new Browser();
  r = await rejoin.post('/api/auth/sign-in/email', { email: 'afrid@lumera.test', password: 'linen-orchard-falcon-63' }, { 'X-Lumera-Invitation': back });
  check('signing in from a new invitation is allowed', r.status === 200, r.data);
  r = await rejoin.post(`/api/invites/${back}/accept`);
  check('…and accepting restores access', r.status === 200 && (await rejoin.get('/api/me')).data.workspace?.role === 'admin', r.data);
} finally {
  await closeDb();
  // The setup script needs the database to itself, so this runs after closing it.
  const again = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', 'server/scripts/invite-owner.ts', 'intruder@lumera.test'], { cwd: ROOT, env: { ...process.env, ...env }, encoding: 'utf8' });
  check('first-owner setup cannot be repeated once staff exist', again.status !== 0 && /already has staff/.test(again.stderr), again.stderr.slice(-200));
  rmSync(dir, { recursive: true, force: true });
}
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
