import { describe, expect, it } from 'vitest';
import {
  formAnswersSchema,
  formSchemaSchema,
  localizeForm,
  visibleFields,
  type FormSchemaInput,
} from './catalog.ts';

const form = (fields: FormSchemaInput['fields']) => formSchemaSchema.parse({ fields });

const laptop = form([
  { key: 'intro', type: 'info', label: 'Standard laptops only' },
  {
    key: 'model',
    type: 'select',
    label: 'Model',
    required: true,
    options: [
      { value: 'std', label: 'Standard' },
      { value: 'dev', label: 'Developer' },
    ],
  },
  {
    key: 'reason',
    type: 'textarea',
    label: 'Why a developer laptop?',
    required: true,
    showIf: { field: 'model', equals: 'dev' },
  },
  { key: 'urgent', type: 'checkbox', label: 'Urgent' },
  {
    key: 'when',
    type: 'date',
    label: 'Needed by',
    required: true,
    showIf: { field: 'urgent', equals: 'true' },
  },
  {
    key: 'extras',
    type: 'multiselect',
    label: 'Extras',
    options: [
      { value: 'dock', label: 'Dock' },
      { value: 'bag', label: 'Bag' },
    ],
  },
  { key: 'count', type: 'number', label: 'How many' },
]);

const answers = (raw: Record<string, unknown>) => formAnswersSchema(laptop).safeParse(raw);
const issuePaths = (raw: Record<string, unknown>) =>
  (answers(raw).error?.issues ?? []).map((issue) => issue.path.join('.'));

describe('form schema', () => {
  it('refuses duplicate keys, empty choices and conditions on later or layout fields', () => {
    const result = formSchemaSchema.safeParse({
      fields: [
        { key: 'a', type: 'select', label: 'A' },
        { key: 'a', type: 'text', label: 'Again' },
        { key: 'b', type: 'text', label: 'B', showIf: { field: 'c', equals: 'x' } },
        { key: 'c', type: 'section', label: 'C' },
        { key: 'd', type: 'text', label: 'D', showIf: { field: 'c', equals: 'x' } },
      ],
    });
    expect(result.error?.issues.map((i) => i.path.join('.'))).toEqual([
      'fields.0.options',
      'fields.1.key',
      'fields.2.showIf',
      'fields.4.showIf',
    ]);
  });
});

describe('formAnswersSchema', () => {
  it('keeps visible answers only and drops unknown keys', () => {
    expect(
      answers({ model: 'std', reason: 'hidden', extras: ['dock', 'dock'], x: 1 }).data,
    ).toEqual({
      model: 'std',
      urgent: false,
      extras: ['dock'],
    });
  });

  it('requires fields only while they show', () => {
    expect(issuePaths({})).toEqual(['model']);
    expect(issuePaths({ model: 'dev' })).toEqual(['reason']);
    expect(issuePaths({ model: 'std', urgent: true })).toEqual(['when']);
    expect(
      answers({ model: 'dev', reason: ' Builds ', urgent: true, when: '2026-12-31' }).data,
    ).toEqual({
      model: 'dev',
      reason: 'Builds',
      urgent: true,
      when: '2026-12-31',
    });
  });

  it('checks each answer against its field type', () => {
    expect(issuePaths({ model: 'gold', extras: ['car'], count: '3' })).toEqual([
      'model',
      'extras',
      'count',
    ]);
    expect(issuePaths({ model: 'std', urgent: true, when: '2026-02-30' })).toEqual(['when']);
  });

  it('a required checkbox must be ticked', () => {
    const terms = form([{ key: 'agree', type: 'checkbox', label: 'I agree', required: true }]);
    expect(formAnswersSchema(terms).safeParse({ agree: false }).success).toBe(false);
    expect(formAnswersSchema(terms).parse({ agree: true })).toEqual({ agree: true });
  });
});

describe('visibleFields', () => {
  it('hides dependants of hidden fields even with stale answers', () => {
    const keys = (raw: Record<string, unknown>) => visibleFields(laptop, raw).map((f) => f.key);
    expect(keys({ model: 'dev' })).toContain('reason');
    expect(keys({ model: 'std', reason: 'stale' })).not.toContain('reason');
    expect(keys({ urgent: true })).toContain('when');
  });
});

describe('localizeForm', () => {
  it('replaces translated labels and keeps the rest', () => {
    const th = localizeForm(laptop, {
      model: { label: 'รุ่น', options: { dev: 'นักพัฒนา' } },
      reason: { help: '' },
    });
    const model = th.fields[1];
    expect(model?.label).toBe('รุ่น');
    expect(model?.options.map((o) => o.label)).toEqual(['Standard', 'นักพัฒนา']);
    expect(th.fields[2]?.label).toBe('Why a developer laptop?');
  });
});
