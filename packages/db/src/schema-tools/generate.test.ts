import { describe, expect, it } from 'vitest';
import { addNoAction, composeSchema, transformLine } from './generate.ts';

describe('transformLine', () => {
  it('maps String to NVARCHAR(450) and // @long to NVARCHAR(MAX) on SQL Server', () => {
    expect(transformLine('sqlserver', '  name String')).toBe('  name String @db.NVarChar(450)');
    expect(transformLine('sqlserver', '  body String? // @long — html')).toBe(
      '  body String? @db.NVarChar(Max) // @long — html',
    );
    expect(transformLine('sqlserver', '  id String @id // UUIDv7')).toBe(
      '  id String @id @db.NVarChar(450) // UUIDv7',
    );
  });

  it('maps // @long to TEXT on PostgreSQL and leaves SQLite alone', () => {
    expect(transformLine('postgresql', '  body String // @long')).toBe(
      '  body String @db.Text // @long',
    );
    expect(transformLine('postgresql', '  name String')).toBe('  name String');
    expect(transformLine('sqlite', '  body String // @long')).toBe('  body String // @long');
  });

  it('does not touch non-String fields, block attributes or comments', () => {
    expect(transformLine('sqlserver', '  n Int @default(0)')).toBe('  n Int @default(0)');
    expect(transformLine('sqlserver', '  @@index([name])')).toBe('  @@index([name])');
    expect(transformLine('sqlserver', '  // a comment')).toBe('  // a comment');
  });
});

describe('addNoAction', () => {
  it('adds NoAction to relations that declare fields', () => {
    expect(addNoAction('  team Team @relation(fields: [teamId], references: [id])')).toBe(
      '  team Team @relation(fields: [teamId], references: [id], onDelete: NoAction, onUpdate: NoAction)',
    );
    expect(addNoAction('  m User? @relation("M", fields: [mId], references: [id])')).toContain(
      'onDelete: NoAction',
    );
  });

  it('leaves back-relations and explicit actions alone', () => {
    expect(addNoAction('  reports User[] @relation("UserManager")')).toBe(
      '  reports User[] @relation("UserManager")',
    );
    const explicit = '  t T @relation(fields: [tId], references: [id], onDelete: NoAction)';
    expect(addNoAction(explicit)).toBe(explicit);
  });
});

describe('composeSchema', () => {
  it('adds the provider header and keeps a stable file order', () => {
    const schema = composeSchema('postgresql', [
      { name: 'b.prisma', content: 'model B {\n  id String @id\n}' },
      { name: 'a.prisma', content: 'model A {\n  id String @id\n}' },
    ]);
    expect(schema).toContain('provider = "postgresql"');
    expect(schema).toContain('output                 = "../../../generated/postgresql"');
    expect(schema.indexOf('---- a.prisma')).toBeLessThan(schema.indexOf('---- b.prisma'));
  });
});
