import '@testing-library/jest-dom/vitest';
import { cleanup, configure } from '@testing-library/react';
import { afterEach } from 'vitest';

// Vitest runs without globals, so Testing Library cannot register its own cleanup.
afterEach(() => cleanup());

// CI runs every package's suite at once: the first render of a route (cold imports, the first
// queries) can take longer than Testing Library's default 1 s for `findBy*` / `waitFor`
// (the pause banner test missed it by half a second on a loaded runner, as quests did in P17).
configure({ asyncUtilTimeout: 10_000 });
