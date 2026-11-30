// SPEC-M20 AC1: which industry's look setup and login show.
import { describe, expect, it } from 'vitest';
import { authIndustry, industryFromQuery } from './auth-industry';

describe('authIndustry: unit > invite > chooser > none', () => {
  it('the unit this device belongs to wins over everything', () => {
    expect(authIndustry({ unit: 'carpet', invite: 'bags', chosen: 'bags' })).toBe('carpet');
  });
  it('then the invite being opened', () => {
    expect(authIndustry({ invite: 'bags', chosen: 'carpet' })).toBe('bags');
  });
  it('then the choice from the chooser', () => {
    expect(authIndustry({ chosen: 'bags' })).toBe('bags');
  });
  it('nothing known: the neutral 1ERP look', () => {
    expect(authIndustry({})).toBeNull();
  });
  it('ignores ids without a pack at every level', () => {
    expect(authIndustry({ unit: 'shoes', invite: 'bags' })).toBe('bags');
    expect(authIndustry({ invite: '', chosen: 'toString' })).toBeNull();
  });
});

describe('industryFromQuery', () => {
  it('reads ?industry= and drops unknown values', () => {
    expect(industryFromQuery('?industry=bags')).toBe('bags');
    expect(industryFromQuery('?industry=carpet&x=1')).toBe('carpet');
    expect(industryFromQuery('?industry=shoes')).toBeUndefined();
    expect(industryFromQuery('')).toBeUndefined();
  });
});
