/**
 * "Possible imitation" (P15 §5): an unverified collection whose name or symbol reads like a
 * verified one's (same letters after folding digits and common Cyrillic/Greek homoglyphs into
 * Latin) gets a warning on its page and in cart lines. The folding table is the one Pump uses for
 * coins (P11 §5), so a lookalike is judged the same way across the apps.
 */

/** Characters folded to the Latin capital they imitate. */
const FOLD: Record<string, string> = {
  '0': 'O',
  '1': 'I',
  '3': 'E',
  '4': 'A',
  '5': 'S',
  '6': 'G',
  '7': 'T',
  '8': 'B',
  '9': 'G',
  L: 'I',
  // Cyrillic capitals and small letters that look Latin
  '\u0410': 'A',
  '\u0412': 'B',
  '\u0415': 'E',
  '\u041A': 'K',
  '\u041C': 'M',
  '\u041D': 'H',
  '\u041E': 'O',
  '\u0420': 'P',
  '\u0421': 'C',
  '\u0422': 'T',
  '\u0425': 'X',
  '\u0423': 'Y',
  '\u0406': 'I',
  '\u0408': 'J',
  '\u0405': 'S',
  '\u0500': 'D',
  '\u051A': 'Q',
  '\u051C': 'W',
  '\u0430': 'A',
  '\u0432': 'B',
  '\u0435': 'E',
  '\u043A': 'K',
  '\u043C': 'M',
  '\u043D': 'H',
  '\u043E': 'O',
  '\u0440': 'P',
  '\u0441': 'C',
  '\u0442': 'T',
  '\u0445': 'X',
  '\u0443': 'Y',
  '\u0456': 'I',
  '\u0458': 'J',
  '\u0455': 'S',
  '\u0501': 'D',
  '\u051B': 'Q',
  '\u051D': 'W',
  // Greek
  '\u0391': 'A',
  '\u0392': 'B',
  '\u0395': 'E',
  '\u0396': 'Z',
  '\u0397': 'H',
  '\u0399': 'I',
  '\u039A': 'K',
  '\u039C': 'M',
  '\u039D': 'N',
  '\u039F': 'O',
  '\u03A1': 'P',
  '\u03A4': 'T',
  '\u03A5': 'Y',
  '\u03A7': 'X',
  '\u03BF': 'O',
  '\u03BD': 'V',
  '\u03C1': 'P',
  '\u03C4': 'T',
  '\u03C5': 'U',
  '\u03C7': 'X',
  '\u03B1': 'A',
  '\u03B9': 'I',
};

/** Folded form used for comparison: NFKC, homoglyphs → Latin capitals, only A–Z kept. */
export function skeleton(s: string): string {
  let out = '';
  for (const ch of s.normalize('NFKC')) {
    const f = FOLD[ch] ?? ch.toUpperCase();
    const g = FOLD[f] ?? f;
    if (/^[A-Z]$/.test(g)) out += g;
  }
  return out;
}

export interface VerifiedCollection {
  address: string;
  name: string;
  symbol: string;
}

/**
 * The verified collection this one imitates, or null. A verified collection, or a name whose
 * skeleton is under 3 letters, is never flagged.
 */
export function findImitation(
  c: { address: string; name: string; symbol: string; verified: boolean },
  verified: readonly VerifiedCollection[],
): VerifiedCollection | null {
  if (c.verified) return null;
  const name = skeleton(c.name);
  const sym = skeleton(c.symbol);
  for (const ref of verified) {
    if (ref.address === c.address) continue;
    const rn = skeleton(ref.name);
    if (rn.length >= 3 && rn === name) return ref;
    // "TRENCH RATS V2" against "Trench Rats": one name contains the other (long names only)
    if (rn.length >= 5 && name.length >= 5 && (name.includes(rn) || rn.includes(name))) return ref;
    const rs = skeleton(ref.symbol);
    if (rs.length >= 3 && rs === sym) return ref;
  }
  return null;
}
