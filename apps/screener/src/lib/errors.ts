/** One line of English for any error the UI shows (chain errors are already humanized by the SDK). */
import { ApiError, TxError, WalletError } from '@degen/sdk/errors';

export function errorText(e: unknown): string {
  if (e instanceof TxError) return e.hint ? `${e.title}. ${e.hint}` : e.title;
  if (e instanceof ApiError) {
    if (e.status === 401) return 'Sign in first';
    if (e.status === 403) return e.message || 'Not allowed';
    if (e.status === 429) return 'Too many requests. Wait a moment';
    return e.message || 'Request failed';
  }
  if (e instanceof WalletError) return e.message || 'Wallet error';
  if (e instanceof Error) return e.message || 'Something went wrong';
  return 'Something went wrong';
}
