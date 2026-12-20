import { HubProvider } from '../data/hub-context.tsx';
import { Brand } from '../pages/Brand.tsx';
import { mount } from './mount.tsx';

mount(
  <HubProvider>
    <Brand />
  </HubProvider>,
);
