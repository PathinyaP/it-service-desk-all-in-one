import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MODELS_DIR } from '../paths.ts';
import { lintModels } from './lint.ts';

function rules(content: string): string[] {
  return lintModels([{ name: 'test.prisma', content }]).map((issue) => issue.rule);
}

describe('lintModels', () => {
  it('accepts a portable model', () => {
    expect(
      rules(`model Team {
  id        String   @id
  name      String // @long
  leadId    String?
  lead      User?    @relation(fields: [leadId], references: [id])
  @@index([name])
}
model User {
  id    String @id
  email String @unique
  teams Team[]
}`),
    ).toEqual([]);
  });

  it.each([
    ['enum Color {\n  RED\n}', 'no-enum'],
    ['model A {\n  id String @id\n  tags String[]\n}', 'no-scalar-list'],
    ['model A {\n  id String @id\n  data Json\n}', 'no-json-type'],
    ['model A {\n  id String @id\n  email String? @unique\n}', 'no-nullable-unique'],
    [
      'model A {\n  id String @id\n  a String?\n  b String\n  @@unique([a, b])\n}',
      'no-nullable-unique',
    ],
    ['model A {\n  id Int @id\n}', 'string-ids'],
    ['model A {\n  id String @id @default(uuid())\n}', 'no-db-generated-id'],
    ['model A {\n  id String @id @db.VarChar(36)\n}', 'no-native-types'],
    ['model A {\n  id String @id\n  n Int // @long\n}', 'long-on-string'],
    ['model A {\n  name String\n}', 'require-id'],
    ['model A {\n  id String @id\n  x Color\n}', 'unknown-type'],
    [
      'model A {\n  id String @id\n  bId String\n  b B @relation(fields: [bId], references: [id], onDelete: Cascade)\n}\nmodel B {\n  id String @id\n  a A[]\n}',
      'no-referential-action',
    ],
    ['datasource db {\n  provider = "sqlite"\n}', 'no-datasource'],
  ])('rejects %j (%s)', (content, rule) => {
    expect(rules(content)).toContain(rule);
  });

  it('passes on the real models', () => {
    const files = readdirSync(MODELS_DIR)
      .filter((name) => name.endsWith('.prisma'))
      .map((name) => ({ name, content: readFileSync(join(MODELS_DIR, name), 'utf8') }));
    expect(lintModels(files)).toEqual([]);
  });
});
