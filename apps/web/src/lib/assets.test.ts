import { describe, expect, it } from 'vitest';
import { guessMapping, importColumns } from './assets.ts';

const types = [
  {
    id: 't1',
    key: 'laptop',
    name: 'Laptop',
    isActive: true,
    assetCount: 0,
    fields: [{ key: 'ramGb', label: 'RAM', kind: 'number' as const, required: false, options: [] }],
  },
];

describe('importColumns', () => {
  it('lists fixed columns then custom fields', () => {
    const columns = importColumns(types);
    expect(columns[0]).toBe('assetTag');
    expect(columns.at(-1)).toBe('cf.ramGb');
  });
});

describe('guessMapping', () => {
  it('matches headers ignoring case, spaces and the cf. prefix', () => {
    expect(
      guessMapping(['Asset Tag', 'NAME', 'serial_number', 'RAM GB', 'Other'], importColumns(types)),
    ).toEqual({
      assetTag: 'Asset Tag',
      name: 'NAME',
      serialNumber: 'serial_number',
      'cf.ramGb': 'RAM GB',
    });
  });
});
