// Dashboard, agent/team performance and list exports (M11.2, FR-RPT-1..3). Other test files share
// the database, so every check is narrowed to this run's team.
import { createDatabase, newId, seedDefaults, type Database } from '@itdesk/db';
import { dashboardSchema, performanceRowSchema } from '@itdesk/shared';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { z } from 'zod';
import { buildApp } from '../src/app.ts';
import { Actors, as, type Actor } from './actors.ts';
import { testConfig } from './helpers.ts';

const run = newId().slice(-8);
let database: Database;
let app: FastifyInstance;
let agent: Actor;
let lead: Actor;
let exporter: Actor;
let nobody: Actor;
let teamId: string;
let resolvedNumber: string;

const get = (actor: Actor, url: string) => app.inject(as(actor, { method: 'GET', url }));
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

async function ticket(title: string): Promise<string> {
  const res = await app.inject(
    as(agent, {
      method: 'POST',
      url: '/api/v1/tickets',
      payload: { title, teamId, assigneeId: agent.id, impact: 'HIGH', urgency: 'HIGH' },
    }),
  );
  expect(res.statusCode, res.body).toBe(201);
  return z.object({ id: z.string() }).parse(res.json()).id;
}

beforeAll(async () => {
  database = await createDatabase({ provider: inject('dbProvider'), url: inject('dbUrl') });
  await seedDefaults(database);
  app = await buildApp(testConfig(), {
    database: await createDatabase({ provider: inject('dbProvider'), url: inject('dbUrl') }),
    authRateLimits: { login: 10_000, reset: 10_000 },
  });
  const actors = new Actors(app, database);
  agent = await actors.create([
    'ticket.create',
    'ticket.read.all',
    'ticket.update.all',
    'ticket.assign.all',
  ]);
  lead = await actors.create(['report.read.team']);
  exporter = await actors.create(['report.read.all', 'report.export', 'ticket.read.all']);
  nobody = await actors.create(['ticket.read.all']);
  teamId = newId();
  await database.client.team.create({ data: { id: teamId, name: `Reports ${run}` } });
  await database.client.teamMember.createMany({
    data: [agent.id, lead.id].map((userId) => ({ teamId, userId })),
  });

  await ticket(`Open ${run}`);
  const done = await ticket(`Done ${run}`);
  // Resolved two hours after creation, first answer after ten minutes.
  const created = new Date(Date.now() - 3 * 3_600_000);
  await database.client.ticket.update({
    where: { id: done },
    data: {
      createdAt: created,
      firstRespondedAt: new Date(created.getTime() + 10 * 60_000),
      resolvedAt: new Date(created.getTime() + 2 * 3_600_000),
      statusCategory: 'RESOLVED',
    },
  });
  resolvedNumber = (await database.client.ticket.findUniqueOrThrow({ where: { id: done } })).number;
});

afterAll(async () => {
  await app.close();
  await database.disconnect();
});

describe('dashboard', () => {
  it('counts the team tickets for a team reader', async () => {
    const res = await get(lead, `/api/v1/dashboard?days=7&teamId=${teamId}`);
    expect(res.statusCode, res.body).toBe(200);
    const d = dashboardSchema.parse(res.json());
    expect(d.open.total).toBe(1);
    expect(d.open.byTeam).toEqual([{ key: teamId, label: `Reports ${run}`, count: 1 }]);
    expect(d.open.byAge.find((a) => a.key === '1d')?.count).toBe(1);
    expect(d.createdVsResolved).toHaveLength(7);
    expect(d.createdVsResolved.reduce((n, day) => n + day.resolved, 0)).toBe(1);
    expect(d.budget).toBeNull();
  });

  it('keeps team readers to their teams', async () => {
    expect((await get(lead, `/api/v1/dashboard?teamId=${newId()}`)).statusCode).toBe(404);
    expect((await get(nobody, '/api/v1/dashboard')).statusCode).toBe(403);
    expect((await get(lead, '/api/v1/dashboard?days=12')).statusCode).toBe(400);
    expect((await get(exporter, '/api/v1/dashboard')).statusCode).toBe(200);
  });
});

describe('performance', () => {
  it('averages first response and resolution per agent', async () => {
    const res = await get(lead, `/api/v1/reports/performance?teamId=${teamId}&days=7`);
    expect(res.statusCode, res.body).toBe(200);
    const rows = z.array(performanceRowSchema).parse(res.json());
    expect(rows).toEqual([
      {
        id: agent.id,
        name: expect.any(String) as string,
        resolved: 1,
        avgFirstResponseMinutes: 10,
        avgResolutionMinutes: 120,
      },
    ]);
  });

  it('exports only with report.export', async () => {
    const url = `/api/v1/reports/performance?groupBy=team&teamId=${teamId}`;
    expect((await get(lead, `${url}&format=csv`)).statusCode).toBe(403);
    const csv = await get(exporter, `${url}&format=csv`);
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.body).toContain(`Reports ${run},1,10,120`);
    const xlsx = await get(exporter, `${url}&format=xlsx`);
    expect(xlsx.statusCode).toBe(200);
    expect(xlsx.headers['content-type']).toBe(XLSX);
  });
});

describe('ticket export', () => {
  it('downloads the filtered list as CSV or XLSX', async () => {
    const csv = await get(exporter, `/api/v1/tickets/export?teamId=${teamId}&format=csv`);
    expect(csv.statusCode, csv.body).toBe(200);
    expect(csv.body.split('\r\n')[0]).toBe(
      '﻿number,type,title,status,priority,team,assignee,requester,createdAt,updatedAt',
    );
    expect(csv.body).toContain(resolvedNumber);
    expect(csv.body).toContain(`Open ${run}`);
    const xlsx = await get(exporter, `/api/v1/tickets/export?teamId=${teamId}&format=xlsx`);
    expect(xlsx.headers['content-type']).toBe(XLSX);
    expect(xlsx.headers['content-disposition']).toContain('tickets.xlsx');
    expect((await get(nobody, '/api/v1/tickets/export')).statusCode).toBe(403);
  });
});
