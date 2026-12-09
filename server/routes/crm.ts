import { Hono } from 'hono';
import { z } from 'zod';
import { readJson } from '../http.ts';
import { assertCan, permCtx, type AppEnv } from '../auth/context.ts';
import { actorOf, todayOf, tzOf } from './helpers.ts';
import * as crm from '../services/crm.ts';
import { getClientDetail } from '../services/projects.ts';
import { can } from '../../shared/permissions.ts';
import { contactPatchSchema, contactSchema, dealPatchSchema, dealSchema, interactionSchema, uuidSchema } from '../../shared/schemas.ts';

export const deals = new Hono<AppEnv>();

const dealQuery = z.object({
  stage: z.string().max(80).optional(),
  clientId: uuidSchema.optional(),
  ownerId: z.string().max(64).optional(),
  open: z.enum(['1']).optional(),
  followUps: z.enum(['1']).optional(),
});

deals.get('/', async (c) => {
  const q = dealQuery.parse(c.req.query());
  return c.json(await crm.listDeals(c.get('org').id, { stage: q.stage, clientId: q.clientId, ownerId: q.ownerId, open: q.open === '1', followUpBy: q.followUps === '1' ? todayOf(c) : undefined }));
});

deals.get('/summary', async (c) => {
  const today = todayOf(c);
  return c.json(await crm.pipelineSummary(c.get('org').id, today, `${today.slice(0, 7)}-01`, tzOf(c)));
});

deals.post('/', async (c) => {
  const result = await crm.createDeal(actorOf(c), await readJson(c, dealSchema));
  return c.json(result, result.duplicate ? 200 : 201);
});

deals.get('/:id', async (c) => {
  const orgId = c.get('org').id;
  const deal = await crm.getDeal(orgId, c.req.param('id'));
  const interactions = await crm.listInteractions(orgId, { dealId: deal.id, limit: 100 });
  return c.json({ ...deal, interactions });
});

deals.patch('/:id', async (c) => {
  const input = await readJson(c, dealPatchSchema);
  return c.json(await crm.updateDeal(actorOf(c), c.req.param('id'), input.version, input.changes));
});

deals.delete('/:id', async (c) => {
  assertCan(c, 'deals.delete', 'Only owners and admins can delete deals. Mark it lost instead.');
  await crm.deleteDeal(actorOf(c), c.req.param('id'));
  return c.json({ ok: true });
});

/** Client detail, contacts and the activity log live under /clients/:id. */
export const clientCrm = new Hono<AppEnv>();

clientCrm.get('/:id', async (c) => c.json(await getClientDetail(c.get('org').id, c.req.param('id'))));
clientCrm.post('/:id/contacts', async (c) => c.json(await crm.createContact(actorOf(c), c.req.param('id'), await readJson(c, contactSchema)), 201));

export const contacts = new Hono<AppEnv>();
contacts.patch('/:id', async (c) => c.json(await crm.updateContact(actorOf(c), c.req.param('id'), await readJson(c, contactPatchSchema))));
contacts.delete('/:id', async (c) => {
  await crm.deleteContact(actorOf(c), c.req.param('id'));
  return c.json({ ok: true });
});

export const interactions = new Hono<AppEnv>();
interactions.post('/', async (c) => c.json(await crm.createInteraction(actorOf(c), await readJson(c, interactionSchema)), 201));
interactions.delete('/:id', async (c) => {
  await crm.deleteInteraction(actorOf(c), c.req.param('id'), can(permCtx(c), 'crm.deleteAnyInteraction'));
  return c.json({ ok: true });
});
