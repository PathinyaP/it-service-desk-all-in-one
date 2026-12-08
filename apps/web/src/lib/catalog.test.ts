import { describe, expect, it } from 'vitest';
import { fieldErrors, moveField, newField } from './catalog.ts';

describe('form builder helpers', () => {
  it('gives new fields an unused key and choices a first option', () => {
    const first = newField('select', [], 'Question');
    expect(first).toMatchObject({ key: 'select1', options: [{ value: 'option1' }] });
    expect(newField('select', [first], 'Question').key).toBe('select2');
    expect(newField('text', [first], 'Question').options).toEqual([]);
  });

  it('moves a field up or down and ignores moves past the ends', () => {
    expect(moveField(['a', 'b', 'c'], 1, -1)).toEqual(['b', 'a', 'c']);
    expect(moveField(['a', 'b', 'c'], 2, 1)).toEqual(['a', 'b', 'c']);
  });

  it('maps client and server issues to field keys, first message wins', () => {
    expect(
      fieldErrors([
        { path: ['model'], message: 'Required' },
        { path: 'answers.reason', message: 'Too long' },
        { path: 'answers.model', message: 'Other' },
      ]),
    ).toEqual({ model: 'Required', reason: 'Too long' });
  });
});
