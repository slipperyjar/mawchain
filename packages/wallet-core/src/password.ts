/**
 * Password strength check for the vault password (P08 §1: at least 8 characters, strength shown).
 * A small, dependency-free estimator: character-class entropy with penalties for repeats,
 * sequences, keyboard runs and the most common passwords. It is a guide for the user, not a proof;
 * the real protection is PBKDF2-SHA256 with 600k iterations in `@degen/sdk/crypto`.
 */
import { MIN_PASSWORD_LENGTH } from './constants.ts';

export type StrengthScore = 0 | 1 | 2 | 3 | 4;

export interface PasswordStrength {
  score: StrengthScore;
  label: 'Too short' | 'Weak' | 'Fair' | 'Good' | 'Strong';
  /** Rough entropy estimate in bits. */
  bits: number;
  /** One short hint, empty when the password is strong. */
  hint: string;
  /** Whether the wallet accepts it (length ≥ 8 and score ≥ 2). */
  acceptable: boolean;
}

const COMMON = new Set([
  'password',
  'password1',
  'password123',
  '12345678',
  '123456789',
  '1234567890',
  'qwerty123',
  'qwertyuiop',
  '11111111',
  '00000000',
  'iloveyou',
  'abcdefgh',
  'abc12345',
  'letmein1',
  'welcome1',
  'trustno1',
  'football',
  'baseball',
  'sunshine',
  'princess',
  'superman',
  'whatever',
  'passw0rd',
  'p@ssw0rd',
  'starwars',
  'dragon12',
  'monkey12',
  'degenerate',
  'tothemoon',
  'bitcoin1',
  'ethereum',
  'solana123',
]);

const KEYBOARD_ROWS = ['qwertyuiop', 'asdfghjkl', 'zxcvbnm', '1234567890'];

function poolSize(pw: string): number {
  let pool = 0;
  if (/[a-z]/.test(pw)) pool += 26;
  if (/[A-Z]/.test(pw)) pool += 26;
  if (/[0-9]/.test(pw)) pool += 10;
  if (/[^A-Za-z0-9]/.test(pw)) pool += 33;
  return pool;
}

/** Number of characters that continue a run (aaa, abc, 321, qwe). */
function predictableChars(pw: string): number {
  const s = pw.toLowerCase();
  let count = 0;
  for (let i = 2; i < s.length; i++) {
    const a = s.charCodeAt(i - 2);
    const b = s.charCodeAt(i - 1);
    const c = s.charCodeAt(i);
    const repeat = a === b && b === c;
    const seq = (b - a === 1 && c - b === 1) || (a - b === 1 && b - c === 1);
    const kb = KEYBOARD_ROWS.some(
      (row) =>
        row.includes(s.slice(i - 2, i + 1)) ||
        [...row]
          .reverse()
          .join('')
          .includes(s.slice(i - 2, i + 1)),
    );
    if (repeat || seq || kb) count++;
  }
  return count;
}

export function passwordStrength(password: string): PasswordStrength {
  const pw = password.normalize('NFKC');
  const chars = [...pw];
  if (chars.length < MIN_PASSWORD_LENGTH) {
    return {
      score: 0,
      label: 'Too short',
      bits: 0,
      hint: `Use at least ${MIN_PASSWORD_LENGTH} characters`,
      acceptable: false,
    };
  }
  const lower = pw.toLowerCase();
  const effective = Math.max(1, chars.length - predictableChars(pw));
  const unique = new Set(chars).size;
  let bits = effective * Math.log2(Math.max(poolSize(pw), 2));
  if (unique <= 3) bits = Math.min(bits, 12);
  if (COMMON.has(lower) || COMMON.has(lower.replace(/[0-9!@#$%^&*]+$/, '')))
    bits = Math.min(bits, 10);
  const score: StrengthScore = bits < 28 ? 1 : bits < 45 ? 2 : bits < 65 ? 3 : 4;
  const labels = ['Too short', 'Weak', 'Fair', 'Good', 'Strong'] as const;
  let hint = '';
  if (score < 4) {
    if (COMMON.has(lower)) hint = 'This password is too common';
    else if (unique <= 3) hint = 'Avoid repeating the same characters';
    else if (poolSize(pw) <= 26) hint = 'Mix in capitals, digits or symbols';
    else hint = 'Make it longer: a few random words work well';
  }
  return { score, label: labels[score], bits: Math.round(bits), hint, acceptable: score >= 2 };
}
