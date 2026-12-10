import {
  assetDetailSchema,
  assetImportRequestSchema,
  assetImportResultSchema,
  assetInputSchema,
  assetListQuerySchema,
  assetSummarySchema,
  assetTypeInputSchema,
  assetTypeSchema,
  idParamsSchema,
  ticketAssetLinkSchema,
  ticketAssetParamsSchema,
  exportFormatSchema,
} from '@itdesk/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { RouteDocs } from '../../core/openapi/docs.ts';
import { sendTable } from '../../core/table-export.ts';
import { parseInput } from '../../core/validation.ts';
import { auditActor } from '../identity/routes.ts';
import { principalOf, type RouteAccess } from '../rbac/guard.ts';
import type { AssetService } from './service.ts';

const assetExportQuery = assetListQuerySchema.extend({ format: exportFormatSchema });

const READ: RouteAccess = { anyOf: ['asset.read.own', 'asset.read.all'] };
const WRITE: RouteAccess = 'asset.write';
const doc = (docs: Omit<RouteDocs, 'tags'>): RouteDocs => ({ tags: ['assets'], ...docs });
const created = { 201: { description: 'Created', schema: z.object({ id: z.string() }) } };
const saved = { 204: { description: 'Saved' } } as const;

export function registerAssetRoutes(app: FastifyInstance, assets: AssetService): void {
  registerTypes(app, assets);
  registerAssets(app, assets);
  registerTicketLinks(app, assets);
}

function registerTypes(app: FastifyInstance, assets: AssetService): void {
  const base = '/api/v1/asset-types';
  app.get(
    base,
    {
      config: {
        access: READ,
        docs: doc({
          summary: 'List asset types with their custom fields',
          responses: { 200: { description: 'Types', schema: z.array(assetTypeSchema) } },
        }),
      },
    },
    () => assets.listTypes(),
  );

  app.post(
    base,
    {
      config: {
        access: WRITE,
        docs: doc({
          summary: 'Create an asset type',
          description: 'Key unique (409 `name_taken`).',
          body: assetTypeInputSchema,
          responses: created,
        }),
      },
    },
    async (request, reply) => {
      const input = parseInput(assetTypeInputSchema, request.body);
      return reply.status(201).send(await assets.createType(input, auditActor(request)));
    },
  );

  app.put(
    `${base}/:id`,
    {
      config: {
        access: WRITE,
        docs: doc({
          summary: 'Change an asset type',
          description: 'Values of removed custom fields stay on the assets but are not shown.',
          params: idParamsSchema,
          body: assetTypeInputSchema,
          responses: saved,
        }),
      },
    },
    async (request, reply) => {
      const { id } = parseInput(idParamsSchema, request.params);
      await assets.updateType(
        id,
        parseInput(assetTypeInputSchema, request.body),
        auditActor(request),
      );
      return reply.status(204).send();
    },
  );

  app.delete(
    `${base}/:id`,
    {
      config: {
        access: WRITE,
        docs: doc({
          summary: 'Delete an asset type',
          description: '409 `in_use` while assets use it; make it inactive instead.',
          params: idParamsSchema,
          responses: { 204: { description: 'Deleted' } },
        }),
      },
    },
    async (request, reply) => {
      const { id } = parseInput(idParamsSchema, request.params);
      await assets.deleteType(id, auditActor(request));
      return reply.status(204).send();
    },
  );
}

function registerAssets(app: FastifyInstance, assets: AssetService): void {
  const base = '/api/v1/assets';
  app.get(
    base,
    {
      config: {
        access: READ,
        docs: doc({
          summary: 'List assets',
          description:
            'With `asset.read.own` only assets assigned to the caller. `search` matches tag, name, serial and model. `warrantyBefore` lists warranties ending by that day, soonest first. First 500.',
          query: assetListQuerySchema,
          responses: { 200: { description: 'Assets', schema: z.array(assetSummarySchema) } },
        }),
      },
    },
    async (request) =>
      assets.list(parseInput(assetListQuerySchema, request.query), await principalOf(request)),
  );

  app.get(
    `${base}/export`,
    {
      config: {
        access: 'asset.read.all',
        docs: doc({
          summary: 'Export assets (CSV or XLSX)',
          description:
            'Same filters as the list. Columns as the import uses them (custom fields `cf.<key>`).',
          query: assetExportQuery,
          responses: { 200: { description: 'CSV or XLSX file', binary: true } },
        }),
      },
    },
    async (request, reply) => {
      const { format, ...query } = parseInput(assetExportQuery, request.query);
      return sendTable(reply, 'assets', await assets.exportRows(query), format);
    },
  );

  app.post(
    `${base}/import`,
    {
      config: {
        access: WRITE,
        docs: doc({
          summary: 'Import assets from CSV',
          description:
            '`mapping` names, for each import column (`assetTag` required, `name`, `type` (key or name), `status`, `manufacturer`, `model`, `serialNumber`, `assignedTo` (email), `location` (code or name), `purchaseDate`, `warrantyEnd` (YYYY-MM-DD), `vendor`, `cost`, `currency`, `notes`, `cf.<field key>`), the header in the file; without it headers named like the columns are used. Rows match existing assets by tag and change only mapped columns. `dryRun` (default true) checks without saving. Nothing is saved when any row has an issue. Bad file or mapping: 400 `csv_invalid`.',
          body: assetImportRequestSchema,
          responses: { 200: { description: 'Result per row', schema: assetImportResultSchema } },
        }),
      },
    },
    async (request) => {
      const { csv, mapping, dryRun } = parseInput(assetImportRequestSchema, request.body);
      return assets.importCsv(
        csv,
        mapping,
        dryRun,
        await principalOf(request),
        auditActor(request),
      );
    },
  );

  app.get(
    `${base}/:id`,
    {
      config: {
        access: READ,
        docs: doc({
          summary: 'One asset with history and linked tickets',
          description: '404 when the caller may not see it. Linked tickets need `asset.read.all`.',
          params: idParamsSchema,
          responses: { 200: { description: 'Asset', schema: assetDetailSchema } },
        }),
      },
    },
    async (request) => {
      const { id } = parseInput(idParamsSchema, request.params);
      return assets.get(id, await principalOf(request));
    },
  );

  app.post(
    base,
    {
      config: {
        access: WRITE,
        docs: doc({
          summary: 'Create an asset',
          description:
            'Tag unique (409 `asset_tag_taken`). Custom fields are checked against the type (400 `invalid_custom_field`).',
          body: assetInputSchema,
          responses: created,
        }),
      },
    },
    async (request, reply) => {
      const input = parseInput(assetInputSchema, request.body);
      return reply.status(201).send(await assets.create(input, await principalOf(request)));
    },
  );

  app.put(
    `${base}/:id`,
    {
      config: {
        access: WRITE,
        docs: doc({
          summary: 'Change or assign an asset',
          description:
            'Every changed field adds a history event; a new `assignedToId` is an assignment.',
          params: idParamsSchema,
          body: assetInputSchema,
          responses: saved,
        }),
      },
    },
    async (request, reply) => {
      const { id } = parseInput(idParamsSchema, request.params);
      await assets.update(
        id,
        parseInput(assetInputSchema, request.body),
        await principalOf(request),
      );
      return reply.status(204).send();
    },
  );

  app.delete(
    `${base}/:id`,
    {
      config: {
        access: WRITE,
        docs: doc({
          summary: 'Delete an asset',
          description:
            'For mistakes; retire real assets with the RETIRED status. The tag can be used again.',
          params: idParamsSchema,
          responses: { 204: { description: 'Deleted' } },
        }),
      },
    },
    async (request, reply) => {
      const { id } = parseInput(idParamsSchema, request.params);
      await assets.delete(id, auditActor(request));
      return reply.status(204).send();
    },
  );
}

function registerTicketLinks(app: FastifyInstance, assets: AssetService): void {
  const base = '/api/v1/tickets/:id/assets';
  app.get(
    base,
    {
      config: {
        access: 'authenticated',
        docs: doc({
          summary: "A ticket's linked assets",
          description: 'Anyone who can see the ticket.',
          params: idParamsSchema,
          responses: { 200: { description: 'Assets', schema: z.array(assetSummarySchema) } },
        }),
      },
    },
    async (request) => {
      const { id } = parseInput(idParamsSchema, request.params);
      return assets.assetsOfTicket(id, await principalOf(request));
    },
  );

  app.post(
    base,
    {
      config: {
        access: WRITE,
        docs: doc({
          summary: 'Link an asset to a ticket',
          description: '409 `link_exists` when already linked.',
          params: idParamsSchema,
          body: ticketAssetLinkSchema,
          responses: saved,
        }),
      },
    },
    async (request, reply) => {
      const { id } = parseInput(idParamsSchema, request.params);
      const { assetId } = parseInput(ticketAssetLinkSchema, request.body);
      await assets.link(id, assetId, await principalOf(request));
      return reply.status(204).send();
    },
  );

  app.delete(
    `${base}/:assetId`,
    {
      config: {
        access: WRITE,
        docs: doc({
          summary: 'Unlink an asset from a ticket',
          params: ticketAssetParamsSchema,
          responses: { 204: { description: 'Unlinked' } },
        }),
      },
    },
    async (request, reply) => {
      const { id, assetId } = parseInput(ticketAssetParamsSchema, request.params);
      await assets.unlink(id, assetId, await principalOf(request));
      return reply.status(204).send();
    },
  );
}
