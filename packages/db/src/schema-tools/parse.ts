/**
 * Minimal line-based reader for our own model files. It only has to understand the subset of
 * Prisma schema we write (models, fields, block attributes, comments) — not arbitrary schemas.
 */

export interface SchemaFile {
  name: string;
  content: string;
}

export interface FieldLine {
  name: string;
  type: string;
  isList: boolean;
  isOptional: boolean;
  /** Attribute text without the trailing comment. */
  attributes: string;
  /** Trailing `//` comment including the slashes, or ''. */
  comment: string;
}

/** Split a line into code and trailing `//` comment, ignoring `//` inside string literals. */
export function splitComment(line: string): { code: string; comment: string } {
  let inString = false;
  for (let i = 0; i < line.length - 1; i += 1) {
    const char = line[i];
    if (char === '"' && line[i - 1] !== '\\') inString = !inString;
    if (!inString && char === '/' && line[i + 1] === '/') {
      return { code: line.slice(0, i), comment: line.slice(i) };
    }
  }
  return { code: line, comment: '' };
}

const FIELD_RE = /^\s*(\w+)\s+(\w+)(\[\])?(\?)?(.*)$/;

/** Parse a field line inside a model block; null for blank lines, comments and `@@` attributes. */
export function parseFieldLine(line: string): FieldLine | null {
  const { code, comment } = splitComment(line);
  const trimmed = code.trim();
  if (trimmed === '' || trimmed.startsWith('@@') || trimmed === '}') return null;
  const match = FIELD_RE.exec(code);
  if (!match) return null;
  const [, name = '', type = '', list, optional, rest = ''] = match;
  return {
    name,
    type,
    isList: list === '[]',
    isOptional: optional === '?',
    attributes: rest.trim(),
    comment: comment.trim(),
  };
}

export type BlockKind = 'model' | 'enum' | 'generator' | 'datasource' | 'view' | 'type';

const BLOCK_RE = /^\s*(model|enum|generator|datasource|view|type)\s+(\w+)\s*\{/;

export interface Block {
  kind: BlockKind;
  name: string;
  file: string;
  /** 1-based line number of the block header. */
  line: number;
  /** Body lines with their 1-based line numbers. */
  body: { text: string; line: number }[];
}

/** Find top-level blocks. Our files never nest braces inside a block body. */
export function readBlocks(file: SchemaFile): Block[] {
  const blocks: Block[] = [];
  let current: Block | null = null;
  file.content.split(/\r?\n/).forEach((text, index) => {
    const lineNo = index + 1;
    if (current === null) {
      const match = BLOCK_RE.exec(splitComment(text).code);
      if (match) {
        current = {
          kind: match[1] as BlockKind,
          name: match[2] ?? '',
          file: file.name,
          line: lineNo,
          body: [],
        };
      }
      return;
    }
    if (splitComment(text).code.trim() === '}') {
      blocks.push(current);
      current = null;
      return;
    }
    current.body.push({ text, line: lineNo });
  });
  return blocks;
}

export function isLongText(field: FieldLine): boolean {
  return /(^|\s)\/\/\s*@long\b/.test(field.comment);
}
