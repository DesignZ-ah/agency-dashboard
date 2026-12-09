import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { db, schema } from '../db/client.ts';
import { APP_URL, AUTH_SECRET } from '../env.ts';
import { ApiError } from '../http.ts';

type Identity = { orgId: string; userId: string };
const table = schema.mcpConnections;
const own = (who: Identity) => and(eq(table.userId, who.userId), eq(table.orgId, who.orgId));
const remote = z.object({
  id: z.string().regex(/^[a-z][a-z0-9_-]{0,49}$/), label: z.string().min(1).max(80),
  url: z.string().url().refine(s => { const u = new URL(s); return u.protocol === 'https:' && !u.username && !u.password && !u.hash && !u.search; }),
  readTools: z.array(z.string().min(1)).min(1), auth: z.enum(['bearer', 'none']).default('bearer'),
});
const slack = { id: 'slack', label: 'Slack', url: 'https://mcp.slack.com/mcp', auth: 'slack' as const, readTools: [] as string[] };
type Provider = z.infer<typeof remote> | typeof slack;
export function catalog(): Provider[] {
  const entries = z.array(remote).parse(JSON.parse(process.env.LUME_MCP_SERVERS || '[]'));
  const providers = [slack, ...entries];
  if (new Set(providers.map(p => p.id)).size !== providers.length) throw new Error('Duplicate MCP provider id');
  return providers;
}
export function provider(id: string) {
  const p = catalog().find(x => x.id === id);
  if (!p) throw new ApiError(404, 'unknown_connection', 'This MCP server is unavailable.');
  return p;
}
const unavailable = () => new ApiError(502, 'mcp_unavailable', 'The MCP server could not complete the request. Check your connection and provider permissions.');
const key = Buffer.from(hkdfSync('sha256', AUTH_SECRET, 'lumera', 'personal-mcp-v1', 32));
function seal(value: object, binding: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(binding));
  const data = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64url');
}
function open(value: string, binding: string) {
  const data = Buffer.from(value, 'base64url');
  const cipher = createDecipheriv('aes-256-gcm', key, data.subarray(0, 12));
  cipher.setAuthTag(data.subarray(12, 28));
  cipher.setAAD(Buffer.from(binding));
  return JSON.parse(Buffer.concat([cipher.update(data.subarray(28)), cipher.final()]).toString());
}
const binding = (who: Identity, p: Provider) => JSON.stringify([who.orgId, who.userId, p.id, p.url]);
const slackReady = () => Boolean(process.env.SLACK_CLIENT_ID && process.env.SLACK_CLIENT_SECRET);
const redirect = APP_URL + '/app/settings/lume';
const scope = 'search:read.public channels:history';
export async function connections(who: Identity) {
  const rows = await db.select({ provider: table.provider, endpoint: table.endpoint }).from(table).where(own(who));
  return catalog().map(p => ({ id: p.id, label: p.label, auth: p.auth, ready: p.auth !== 'slack' || slackReady(),
    connected: rows.some(row => row.provider === p.id && row.endpoint === p.url) }));
}
export function beginSlack(who: Identity) {
  if (!slackReady()) throw new ApiError(503, 'slack_setup', 'Configure the Lumera Slack app on the server first.');
  const verifier = randomBytes(32).toString('base64url');
  const state = seal({ verifier, expires: Date.now() + 600_000 }, 'oauth:' + binding(who, slack));
  const url = new URL('https://slack.com/oauth/v2_user/authorize');
  url.search = new URLSearchParams({ client_id: process.env.SLACK_CLIENT_ID!, response_type: 'code', scope,
    redirect_uri: redirect, state, code_challenge_method: 'S256', code_challenge: createHash('sha256').update(verifier).digest('base64url') }).toString();
  return { url: url.href };
}
type Credential = { token: string; refresh?: string; expires?: number };
async function exchange(params: Record<string,string>): Promise<Credential> {
  const auth = Buffer.from(process.env.SLACK_CLIENT_ID + ':' + process.env.SLACK_CLIENT_SECRET).toString('base64');
  const res = await fetch('https://slack.com/api/oauth.v2.user.access', { method: 'POST', redirect: 'error',
    headers: { Authorization: 'Basic ' + auth }, body: new URLSearchParams(params), signal: AbortSignal.timeout(12_000) });
  const value = await res.json();
  if (!res.ok || !value.ok || !value.access_token) throw new ApiError(403, 'slack_authorization', 'Slack did not authorize this connection. Reconnect with your Lumera Slack account.');
  return { token: value.access_token, refresh: value.refresh_token, expires: value.expires_in ? Date.now() + value.expires_in * 1000 : undefined };
}
export async function finishSlack(who: Identity, state: string, code: string) {
  let verifier: string;
  try {
    const data = open(state, 'oauth:' + binding(who, slack));
    if (data.expires <= Date.now()) throw Error();
    verifier = data.verifier;
  } catch { throw new ApiError(400, 'invalid_oauth_state', 'Restart the Slack connection from Settings.'); }
  const cred = await exchange({ grant_type: 'authorization_code', code, code_verifier: verifier, redirect_uri: redirect });
  await connect(who, slack, cred);
}
async function useServer<T>(p: Provider, token: string, run: (c: Client) => Promise<T>) {
  const client = new Client({ name: 'lumera-creative', version: '1.0' });
  const transport = new StreamableHTTPClientTransport(new URL(p.url), {
    requestInit: { headers: token ? { Authorization: 'Bearer ' + token } : {} },
    fetch: (input, init) => fetch(input, { ...init, redirect: 'error', signal: AbortSignal.any([AbortSignal.timeout(15_000), ...(init?.signal ? [init.signal] : [])]) }),
  });
  try {
    await client.connect(transport);
    return await run(client);
  } catch (err) { if (err instanceof ApiError) throw err; throw unavailable(); }
  finally {
    if (transport.sessionId) await transport.terminateSession().catch(() => {});
    await client.close().catch(() => {});
  }
}
function permitted(p: Provider, name: string) {
  return p.auth === 'slack' ? /^slack_(search|read)_/.test(name) : p.readTools.includes(name);
}
async function list(client: Client, p: Provider) {
  const tools = [];
  let cursor: string | undefined;
  for (let page = 0; page < 20; page++) {
    const result = await client.listTools({ cursor });
    tools.push(...result.tools.filter(t => permitted(p, t.name)).map(t => ({ name: t.name, description: t.description?.slice(0, 800), inputSchema: t.inputSchema })));
    cursor = result.nextCursor;
    if (!cursor) return tools;
  }
  throw new ApiError(502, 'mcp_catalog', 'The MCP server returned too many tool pages.');
}
export async function connect(who: Identity, p: Provider, cred: Credential) {
  const tools = await useServer(p, cred.token, c => list(c, p));
  if (!tools.length) throw new ApiError(400, 'mcp_no_tools', 'This account has no matching read tools on the MCP server.');
  const credential = seal(cred, binding(who, p));
  await db.insert(table).values({ ...who, provider: p.id, endpoint: p.url, credential })
    .onConflictDoUpdate({ target: [table.orgId, table.userId, table.provider], set: { credential, endpoint: p.url } });
  return { tools: tools.map(t => t.name) };
}
export async function disconnect(who: Identity, id: string) {
  await db.delete(table).where(and(own(who), eq(table.provider, id)));
}
async function credential(who: Identity, p: Provider): Promise<string> {
  return db.transaction(async tx => {
    const where = and(own(who), eq(table.provider, p.id), eq(table.endpoint, p.url));
    const [row] = await tx.select().from(table).where(where).for('update');
    if (!row) throw new ApiError(403, 'mcp_disconnected', 'Connect this server in Settings → Lume & data.');
    const cred: Credential = open(row.credential, binding(who, p));
    if (!cred.expires || cred.expires > Date.now() + 60_000) return cred.token;
    if (!cred.refresh || p.auth !== 'slack') throw new ApiError(403, 'mcp_expired', 'Reconnect this account in Settings.');
    const fresh = await exchange({ grant_type: 'refresh_token', refresh_token: cred.refresh });
    await tx.update(table).set({ credential: seal(fresh, binding(who, p)) }).where(where);
    return fresh.token;
  });
}
export async function readConnection(who: Identity, id: string, tool?: string, args: Record<string, unknown> = {}) {
  const p = provider(id);
  const token = await credential(who, p);
  if (tool && !permitted(p, tool)) throw new ApiError(403, 'mcp_tool_denied', 'This tool is outside the configured read tools.');
  return useServer(p, token, async c => {
    if (!tool) return list(c, p);
    const result = await c.callTool({ name: tool, arguments: args });
    if (result.isError) throw unavailable();
    const text = (result.content as {type: string; text?: string}[] || []).filter(x => x.type === 'text').map(x => x.text).join('\n');
    return { data: (text || JSON.stringify(result.structuredContent ?? {})).slice(0, 18000) };
  });
}
