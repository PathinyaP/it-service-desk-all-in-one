import { z } from 'zod';

/** Supported databases (docs/02-architecture.md §5). `as const` list, never a Prisma enum. */
export const DATABASE_PROVIDERS = ['sqlite', 'sqlserver', 'postgresql'] as const;

export const databaseProviderSchema = z.enum(DATABASE_PROVIDERS);

export type DatabaseProvider = z.infer<typeof databaseProviderSchema>;
