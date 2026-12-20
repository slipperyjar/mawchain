import { describe, expect, it } from 'vitest';
import { asciiSearchTerm, foldSymbol, spoofWarning } from '../src/lib/spoof.ts';

const real = { denom: 't/real', symbol: 'PEPE', verified: true };

describe('spoof check', () => {
  it('folds case, separators, look-alike letters and zero', () => {
    // Cyrillic capital Er and Ie and Greek capital Rho pass for Latin P and E.
    expect(foldSymbol('\u0420\u0415\u03A1\u0415')).toBe('PEPE');
    expect(foldSymbol('p.e-p e')).toBe('PEPE');
    expect(foldSymbol('D0GE')).toBe('DOGE');
    expect(asciiSearchTerm('\u0420E\u0420E')).toBe('PEPE');
  });

  it('strips invisible characters before comparing', () => {
    expect(foldSymbol('PE\u200BPE\u202E')).toBe('PEPE');
  });

  it('warns about an unverified token that reads like a verified one', () => {
    const fake = { denom: 't/fake', symbol: '\u0420EPE', verified: false };
    expect(spoofWarning(fake, [real])).toBe('Not the verified PEPE');
  });

  it('stays quiet for the verified token itself and for distinct symbols', () => {
    expect(spoofWarning(real, [real])).toBeNull();
    expect(spoofWarning({ denom: 't/x', symbol: 'PEPE2', verified: false }, [real])).toBeNull();
    expect(
      spoofWarning({ denom: 't/x', symbol: 'PEPE', verified: false }, [
        { ...real, verified: false },
      ]),
    ).toBeNull();
  });

  it('does not flag the same denom twice', () => {
    expect(spoofWarning({ denom: 't/real', symbol: 'PEPE', verified: false }, [real])).toBeNull();
  });
});
