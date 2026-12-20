import { HubProvider } from '../data/hub-context.tsx';
import { Home } from '../pages/Home.tsx';
import { mount } from './mount.tsx';

mount(
  <HubProvider>
    <Home />
  </HubProvider>,
);
