// Approvals: chains on catalogue items, step rules, fallback approver, decisions from the portal
// and from signed links, and the request status they drive (docs/04-workflows.md §3).
import { createDatabase, newId, seedDefaults, type Database } from '@itdesk/db';
import {
  approvalChainSchema,
  approvalDetailSchema,
  approvalSchema,
  ticketDetailSchema,
  ticketEventSchema,
  ticketStatusSchema,
  type ApprovalChainInput,
} from '@itdesk/shared';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { z } from 'zod';
import { buildApp } from '../src/app.ts';
import { deriveKey } from '../src/core/crypto/secret-box.ts';
import { signApprovalLink, verifyApprovalLink } from '../src/modules/approvals/link.ts';
import { Actors, as, type Actor } from './actors.ts';
import { testConfig } from './helpers.ts';

const run = newId().slice(-6);
const linkKey = deriveKey(testConfig().APP_SECRET, 'approval-link');
let database: Database;
let app: FastifyInstance;
let admin: Actor;
let agent: Actor;
let requester: Actor;
let orphan: Actor;
let manager: Actor;
let memberA: Actor;
let memberB: Actor;
let fallback: Actor;
let teamId: string;

const send = (actor: Actor, method: 'POST' | 'PUT' | 'DELETE', url: string, payload?: object) =>
  app.inject(as(actor, { method, url, ...(payload === undefined ? {} : { payload }) }));
const get = (actor: Actor, url: string) => app.inject(as(actor, { method: 'GET', url }));
const idOf = (res: { statusCode: number; body: string; json: () => unknown }) => {
  expect(res.statusCode, res.body).toBeLessThan(300);
  return z.object({ id: z.string() }).parse(res.json()).id;
};

async function chainItem(steps: ApprovalChainInput['steps']): Promise<string> {
  const chainId = idOf(
    await send(admin, 'POST', '/api/v1/approval-chains', { name: `Chain ${newId()}`, steps }),
  );
  return idOf(
    await send(admin, 'POST', '/api/v1/catalog-items', {
      name: `Item ${newId()}`,
      approvalChainId: chainId,
    }),
  );
}
const request = async (actor: Actor, itemId: string) =>
  idOf(await send(actor, 'POST', `/api/v1/catalog/items/${itemId}/requests`, { answers: {} }));
const mine = async (actor: Actor, status = 'PENDING') =>
  z.array(approvalSchema).parse((await get(actor, `/api/v1/approvals?status=${status}`)).json());
const pendingFor = async (actor: Actor, ticketId: string) => {
  const found = (await mine(actor)).find((a) => a.ticket.id === ticketId);
  if (!found) throw new Error('no pending approval');
  return found.id;
};
const decide = (actor: Actor, id: string, decision: string, comment?: string) =>
  send(actor, 'POST', `/api/v1/approvals/${id}/decision`, { decision, comment });
const ticket = async (id: string) =>
  ticketDetailSchema.parse((await get(agent, `/api/v1/tickets/${id}`)).json());
const history = async (id: string) =>
  z.array(ticketEventSchema).parse((await get(agent, `/api/v1/tickets/${id}/history`)).json());

beforeAll(async () => {
  database = await createDatabase({ provider: inject('dbProvider'), url: inject('dbUrl') });
  await seedDefaults(database);
  app = await buildApp(testConfig(), {
    database: await createDatabase({ provider: inject('dbProvider'), url: inject('dbUrl') }),
    authRateLimits: { login: 10_000, reset: 10_000 },
  });
  const actors = new Actors(app, database);
  admin = await actors.create(['settings.servicedesk.write', 'settings.read', 'org.manage']);
  agent = await actors.create(['ticket.read.all', 'ticket.update.all']);
  const portal = ['ticket.create', 'ticket.read.own'];
  requester = await actors.create(portal);
  orphan = await actors.create(portal);
  manager = await actors.create(portal);
  memberA = await actors.create(portal);
  memberB = await actors.create(portal);
  fallback = await actors.create(portal);
  const db = database.client;
  await db.user.update({ where: { id: requester.id }, data: { managerId: manager.id } });
  teamId = idOf(await send(admin, 'POST', '/api/v1/teams', { name: `Approvers ${run}` }));
  await db.teamMember.createMany({
    data: [memberA, memberB, requester].map((m) => ({ teamId, userId: m.id })),
  });
});

afterAll(async () => {
  await app.close();
  await database.disconnect();
});

describe('signed links', () => {
  it('round-trips and refuses tampering and expiry', () => {
    const now = new Date('2026-12-08T00:00:00Z');
    const link = { approvalId: newId(), expiresAt: new Date('2026-12-15T00:00:00Z') };
    const token = signApprovalLink(linkKey, link);
    expect(verifyApprovalLink(linkKey, token, now)).toEqual(link);
    expect(verifyApprovalLink(linkKey, `${token}x`, now)).toBeNull();
    expect(
      verifyApprovalLink(deriveKey('other'.padEnd(48, 'y'), 'approval-link'), token, now),
    ).toBeNull();
    expect(verifyApprovalLink(linkKey, token, link.expiresAt)).toBeNull();
    expect(verifyApprovalLink(linkKey, 'not-a-token', now)).toBeNull();
    expect(token.length).toBeLessThan(100); // Fastify's path parameter limit
  });
});

describe('chains', () => {
  it('checks step references and lists names', async () => {
    const post = (steps: object[]) =>
      send(admin, 'POST', '/api/v1/approval-chains', { name: 'X', steps });
    expect((await post([{ approverType: 'USER' }])).statusCode).toBe(400);
    expect(
      (await post([{ approverType: 'REQUESTER_MANAGER', approverRef: manager.id }])).statusCode,
    ).toBe(400);
    expect((await post([{ approverType: 'USER', approverRef: newId() }])).json()).toMatchObject({
      code: 'unknown_reference',
    });
    const id = idOf(await post([{ approverType: 'TEAM', approverRef: teamId, rule: 'ALL' }]));
    const chains = z
      .array(approvalChainSchema)
      .parse((await get(admin, '/api/v1/approval-chains')).json());
    expect(chains.find((c) => c.id === id)?.steps).toEqual([
      {
        approverType: 'TEAM',
        approverRef: teamId,
        approverName: `Approvers ${run}`,
        rule: 'ALL',
        condition: null,
        conditionAmount: null,
      },
    ]);
    expect((await get(requester, '/api/v1/approval-chains')).statusCode).toBe(403);
  });
});

describe('the flow', () => {
  it('manager then all team members approve; the request opens', async () => {
    const itemId = await chainItem([
      { approverType: 'REQUESTER_MANAGER' },
      { approverType: 'TEAM', approverRef: teamId, rule: 'ALL' },
    ]);
    const ticketId = await request(requester, itemId);
    const statuses = z
      .array(ticketStatusSchema)
      .parse((await get(agent, '/api/v1/ticket-statuses')).json());
    expect((await ticket(ticketId)).status.key).toBe('pending_approval');
    expect(statuses.some((s) => s.key === 'pending_approval' && s.category === 'PENDING')).toBe(
      true,
    );

    // The desk cannot move it on while it waits.
    const open = statuses.find((s) => s.category === 'OPEN');
    expect(
      (
        await send(agent, 'PUT', `/api/v1/tickets/${ticketId}/status`, { statusId: open?.id })
      ).json(),
    ).toMatchObject({ code: 'approval_pending' });

    const step1 = await pendingFor(manager, ticketId);
    expect((await mine(memberA)).some((a) => a.ticket.id === ticketId)).toBe(false);
    expect((await get(memberA, `/api/v1/approvals/${step1}`)).statusCode).toBe(404);
    const detail = approvalDetailSchema.parse(
      (await get(manager, `/api/v1/approvals/${step1}`)).json(),
    );
    expect(detail.requester.id).toBe(requester.id);
    expect((await decide(manager, step1, 'REJECTED')).statusCode).toBe(400); // reason needed
    expect((await decide(manager, step1, 'APPROVED')).statusCode).toBe(204);
    expect((await decide(manager, step1, 'APPROVED')).json()).toMatchObject({
      code: 'approval_decided',
    });

    // Step 2: every team member except the requester.
    const a = await pendingFor(memberA, ticketId);
    const b = await pendingFor(memberB, ticketId);
    expect((await mine(requester)).some((x) => x.ticket.id === ticketId)).toBe(false);
    expect((await decide(memberA, a, 'APPROVED')).statusCode).toBe(204);
    expect((await ticket(ticketId)).status.key).toBe('pending_approval');

    // Last approval through an emailed link, signed in as the approver.
    const token = signApprovalLink(linkKey, {
      approvalId: b,
      expiresAt: new Date(Date.now() + 86_400_000),
    });
    expect((await get(memberA, `/api/v1/approval-links/${token}`)).statusCode).toBe(403);
    expect((await get(memberB, `/api/v1/approval-links/${token}x`)).json()).toMatchObject({
      code: 'approval_link_invalid',
    });
    expect((await get(memberB, `/api/v1/approval-links/${token}`)).statusCode).toBe(200);
    const linked = await send(memberB, 'POST', `/api/v1/approval-links/${token}/decision`, {
      decision: 'APPROVED',
    });
    expect(linked.statusCode, linked.body).toBe(204);

    expect((await ticket(ticketId)).status.category).toBe('OPEN');
    const all = z
      .array(approvalSchema)
      .parse((await get(requester, `/api/v1/tickets/${ticketId}/approvals`)).json());
    expect(all.map((x) => [x.stepOrder, x.status, x.decidedVia])).toEqual([
      [1, 'APPROVED', 'PORTAL'],
      [2, 'APPROVED', 'PORTAL'],
      [2, 'APPROVED', 'EMAIL_LINK'],
    ]);
    expect((await get(orphan, `/api/v1/tickets/${ticketId}/approvals`)).statusCode).toBe(404);
    const kinds = (await history(ticketId)).map((e) => e.kind);
    expect(kinds.filter((k) => k === 'APPROVAL_REQUESTED')).toHaveLength(2);
    expect(kinds.filter((k) => k === 'APPROVAL_DECIDED')).toHaveLength(3);
  });

  it('a rejection cancels the request and the other approvals', async () => {
    const itemId = await chainItem([{ approverType: 'TEAM', approverRef: teamId, rule: 'ANY' }]);
    const ticketId = await request(requester, itemId);
    const a = await pendingFor(memberA, ticketId);
    const b = await pendingFor(memberB, ticketId);
    expect((await decide(memberA, a, 'REJECTED', 'Not in budget')).statusCode).toBe(204);
    expect((await ticket(ticketId)).status.category).toBe('CANCELLED');
    expect((await decide(memberB, b, 'APPROVED')).json()).toMatchObject({
      code: 'approval_decided',
    });
    const all = z
      .array(approvalSchema)
      .parse((await get(requester, `/api/v1/tickets/${ticketId}/approvals`)).json());
    expect(all.map((x) => [x.status, x.comment])).toEqual([
      ['REJECTED', 'Not in budget'],
      ['CANCELLED', null],
    ]);
  });

  it('one approval is enough for an ANY step', async () => {
    const itemId = await chainItem([{ approverType: 'TEAM', approverRef: teamId, rule: 'ANY' }]);
    const ticketId = await request(requester, itemId);
    expect(
      (await decide(memberB, await pendingFor(memberB, ticketId), 'APPROVED')).statusCode,
    ).toBe(204);
    expect((await ticket(ticketId)).status.category).toBe('OPEN');
    expect((await mine(memberA)).some((x) => x.ticket.id === ticketId)).toBe(false);
  });

  it('cancelling the request cancels its approvals', async () => {
    const itemId = await chainItem([{ approverType: 'USER', approverRef: manager.id }]);
    const ticketId = await request(requester, itemId);
    const id = await pendingFor(manager, ticketId);
    expect((await send(requester, 'POST', `/api/v1/tickets/${ticketId}/cancel`)).statusCode).toBe(
      204,
    );
    expect((await decide(manager, id, 'APPROVED')).json()).toMatchObject({
      code: 'approval_decided',
    });
  });

  it('sends a manager step to the fallback approver, or leaves it waiting', async () => {
    const itemId = await chainItem([{ approverType: 'REQUESTER_MANAGER' }]);
    const waiting = await request(orphan, itemId);
    const none = (await history(waiting)).find((e) => e.kind === 'APPROVAL_REQUESTED');
    expect(none).toMatchObject({ oldValue: 'NO_MANAGER', newValue: 'NO_APPROVER' });
    expect((await ticket(waiting)).status.key).toBe('pending_approval');

    const set = await send(admin, 'PUT', '/api/v1/settings/approvals.fallbackApproverId', {
      value: fallback.id,
    });
    expect(set.statusCode, set.body).toBeLessThan(300);
    const ticketId = await request(orphan, itemId);
    const event = (await history(ticketId)).find((e) => e.kind === 'APPROVAL_REQUESTED');
    expect(event?.oldValue).toBe('NO_MANAGER');
    expect(
      (await decide(fallback, await pendingFor(fallback, ticketId), 'APPROVED')).statusCode,
    ).toBe(204);
    expect((await ticket(ticketId)).status.category).toBe('OPEN');
    await send(admin, 'PUT', '/api/v1/settings/approvals.fallbackApproverId', { value: '' });
  });
});
