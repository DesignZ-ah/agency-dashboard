// Exercise Slack OAuth and the actual MCP client against a simulated remote transport.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';

const dir = mkdtempSync(join(tmpdir(), 'lumera-mcp-'));
Object.assign(process.env, { NODE_ENV: 'development', APP_URL: 'http://localhost:5173', DATABASE_URL: '', DATA_DIR: dir, SLACK_CLIENT_ID: 'fixture', SLACK_CLIENT_SECRET: 'fixture',
  LUME_MCP_SERVERS: JSON.stringify([{ id: 'docs', label: 'Docs', url: 'https://docs.example/mcp', readTools: ['search_docs'], auth: 'bearer' }]) });
const { db, schema, closeDb } = await import('../server/db/client.ts');
const { beginSlack, finishSlack, connections, connect, disconnect, provider, readConnection } = await import('../server/lume/connections.ts');
const original = globalThis.fetch;
let refreshes = 0;
let calls = 0;
globalThis.fetch = async (input, init) => {
  const request = new Request(input, init);
  if (request.url === 'https://slack.com/api/oauth.v2.user.access') {
    const params = new URLSearchParams(await request.text());
    assert.equal(request.headers.get('Authorization'), 'Basic ' + Buffer.from('fixture:fixture').toString('base64'));
    if (params.get('grant_type') === 'refresh_token') {
      refreshes++;
      assert.equal(params.get('refresh_token'), 'rotate-me');
      return Response.json({ ok: true, access_token: 'fresh', expires_in: 3600, refresh_token: 'rotated' });
    }
    assert.ok(params.get('code_verifier'));
    return Response.json({ ok: true, access_token: 'initial', expires_in: 1, refresh_token: 'rotate-me' });
  }
  assert.ok(['https://mcp.slack.com/mcp', 'https://docs.example/mcp'].includes(request.url));
  if (request.method !== 'POST') return new Response(null, { status: 405 });
  const { jsonrpc, id, method, params } = await request.json();
  if (id === undefined) return new Response(null, { status: 202 });
  let result;
  if (method === 'initialize') result = { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'fixture', version: '1' } };
  else if (method === 'tools/list') result = { tools: ['slack_search_public','slack_read_thread','slack_send_message','slack_create_canvas','search_docs','send_message'].map(name => ({ name, inputSchema: { type: 'object' } })) };
  else {
    assert.equal(method, 'tools/call');
    assert.equal(request.headers.get('Authorization'), 'Bearer ' + (params.name === 'slack_search_public' ? 'fresh' : 'personal-token'));
    calls++;
    result = { content: [{ type: 'text', text: 'Kickoff is Friday' }] };
  }
  return Response.json({ jsonrpc, id, result });
};
try {
  const [org] = await db.insert(schema.organizations).values({ name: 'Lumera', slug: 'lumera' }).returning();
  for (const id of ['sam', 'afrid']) {
    await db.insert(schema.user).values({ id, name: id, email: id + '@example.test' });
    await db.insert(schema.memberships).values({ userId: id, orgId: org.id, role: 'admin' });
  }
  const sam = { userId: 'sam', orgId: org.id };
  const afrid = { userId: 'afrid', orgId: org.id };
  const authorization = new URL(beginSlack(sam).url);
  const state = authorization.searchParams.get('state')!;
  assert.equal(authorization.hostname, 'slack.com');
  assert.equal(authorization.searchParams.get('code_challenge_method'), 'S256');
  await assert.rejects(finishSlack(afrid, state, 'test'), /Restart/);
  assert.equal(authorization.origin + authorization.pathname, 'https://slack.com/oauth/v2_user/authorize');
  assert.equal(authorization.searchParams.get('redirect_uri'), 'http://localhost:5173/app/settings/lume');
  assert.equal(authorization.searchParams.get('scope'), 'search:read.public channels:history');
  await finishSlack(sam, state, 'test');
  await assert.rejects(finishSlack(sam, state.slice(0, -2) + 'xx', 'test'), /Restart/);
  const slackTools = await readConnection(sam, 'slack') as { name: string }[];
  assert.deepEqual(slackTools.map(t => t.name).sort(), ['slack_read_thread', 'slack_search_public']);
  await assert.rejects(readConnection(sam, 'slack', 'slack_send_message'), /outside/);
  assert.deepEqual(await readConnection(sam, 'slack', 'slack_search_public'), { data: 'Kickoff is Friday' });
  assert.equal(refreshes, 1);
  await connect(sam, provider('docs'), { token: 'personal-token' });
  const listing = await readConnection(sam, 'docs');
  assert.ok(Array.isArray(listing) && listing.length === 1 && listing[0].name === 'search_docs');
  assert.deepEqual(await readConnection(sam, 'docs', 'search_docs'), { data: 'Kickoff is Friday' });
  await assert.rejects(readConnection(sam, 'docs', 'send_message'), /outside/);
  assert.equal(calls, 2);
  assert.ok((await connections(afrid)).every(p => !p.connected));
  await assert.rejects(readConnection(afrid, 'docs'), /Connect this server/);
  const rows = await db.select().from(schema.mcpConnections);
  assert.ok(rows.every(r => !r.credential.includes('personal-token')));
  await disconnect(sam, 'docs');
  await assert.rejects(readConnection(sam, 'docs'), /Connect this server/);
  await db.delete(schema.memberships).where(eq(schema.memberships.userId, 'sam'));
  assert.equal((await db.select().from(schema.mcpConnections)).length, 0);
  console.log('Passed Slack authorization and refresh, MCP discovery and reads, personal access, tool filtering, disconnect and staff removal.');
} finally {
  globalThis.fetch = original;
  await closeDb();
  rmSync(dir, { recursive: true, force: true });
}
process.exit(0);
