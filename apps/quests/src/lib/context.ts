import { createContext, useContext } from 'react';
import type { DegenQuests } from '@degen/sdk';

export const QuestsContext = createContext<DegenQuests | null>(null);

export function useQuestsClient(): DegenQuests {
  const c = useContext(QuestsContext);
  if (!c) throw new Error('QuestsContext is missing');
  return c;
}
