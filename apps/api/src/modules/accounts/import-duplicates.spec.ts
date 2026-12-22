import 'reflect-metadata';
import { defaultDuplicateOptions } from '@bot/shared';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { describe, expect, it } from 'vitest';
import { AccountImportDto } from './accounts.controller';
import { createComparisonKey, duplicateRules } from './import-duplicates';

describe('import duplicate options', () => {
  it('preserves defaults and ignores optional rules when disabled or excluded by plan', () => {
    expect(duplicateRules({}, true)).toEqual(defaultDuplicateOptions);
    expect(duplicateRules({ checkDuplicate: false, duplicateAction: 'ABORT' }, true)).toBeNull();
    expect(duplicateRules({ checkDuplicate: true, duplicateCriterion: 'LOGIN' }, false)).toBeNull();
  });

  it('validates options without converting strings to booleans', () => {
    const validate = (values: object) => validateSync(plainToInstance(AccountImportDto, values,
      { enableImplicitConversion: true }), { whitelist: true });
    expect(validate({ ...defaultDuplicateOptions, duplicateCaseSensitive: false })).toHaveLength(0);
    expect(validate({
      checkDuplicate: 'false', duplicateCaseSensitive: 'true', duplicateScope: 'OTHER_BOT',
      duplicateCriterion: 'UNKNOWN', duplicateAction: 'OVERWRITE',
    })).toHaveLength(5);
  });

  it('compares identifiers without truncation and treats URLs and opaque keys as whole values', () => {
    const rules = { ...defaultDuplicateOptions, duplicateCriterion: 'LOGIN' as const, duplicateCaseSensitive: false };
    const key = createComparisonKey(rules);
    for (const delimiter of [':', '|', ';', '\t']) {
      expect(key('  Alice@Demo.test' + delimiter + 'value\nnote')).toBe('alice@demo.test');
    }
    expect(key('https://example.test/item')).toBe('https://example.test/item');
    expect(key('x'.repeat(100))).toHaveLength(100);
    expect(createComparisonKey(defaultDuplicateOptions)(' A\nB ')).toBe('A\nB');
  });

  it('extracts the first address and treats field separators as literals', () => {
    const email = createComparisonKey({ ...defaultDuplicateOptions, duplicateCriterion: 'EMAIL' });
    expect(email('Note\nAlice+shop@demo.test | other@demo.test')).toBe('Alice+shop@demo.test');
    expect(email('user:only')).toBeUndefined();
    const key = (duplicateDelimiter: string) => createComparisonKey({
      ...defaultDuplicateOptions, duplicateCriterion: 'FIELD', duplicateDelimiter, duplicateFieldIndex: 3,
    });
    expect(key('||')('a||||  C ||d')).toBe('C');
    expect(key('\\t')('one\ttwo\tthree')).toBe('three');
    expect(key('|')('a|b')).toBeUndefined();
  });

  it('reads scalar own properties, preferring literal JSON keys over nested values', () => {
    const key = createComparisonKey({ ...defaultDuplicateOptions, duplicateCriterion: 'JSON', duplicateJsonKey: 'user.id' });
    expect(key('{"user":{"id":0}}')).toBe('0');
    expect(key('{"user":{"id":1},"user.id":false}')).toBe('false');
    for (const raw of ['{}', '{"user":{"id":[]}}', '{"user":{"id":null}}', 'invalid']) expect(key(raw)).toBeUndefined();
  });

  it('uses the first regex capture or the entire match and rejects invalid patterns', () => {
    const key = (duplicatePattern: string) => createComparisonKey({
      ...defaultDuplicateOptions, duplicateCriterion: 'REGEX', duplicateCaseSensitive: false, duplicatePattern,
    });
    expect(key('ID=([A-Z]+)')('id=AbC:123')).toBe('abc');
    expect(key('\\d+')('order-123')).toBe('123');
    expect(key('id=(.*)')('id=')).toBeUndefined();
    expect(() => key('(')).toThrow('RE2');
    expect(() => key('(?<=id=)a')).toThrow('RE2');
  });

  it('does not accept incomplete extraction settings', () => {
    for (const duplicateCriterion of ['FIELD', 'JSON', 'REGEX'] as const) {
      expect(() => duplicateRules({ duplicateCriterion }, true)).toThrow();
    }
    expect(() => duplicateRules({ duplicateCriterion: 'FIELD', duplicateFieldIndex: 0, duplicateDelimiter: '|' }, true)).toThrow();
  });
});
