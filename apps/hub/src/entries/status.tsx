import { HubProvider } from '../data/hub-context.tsx';
import { Status } from '../pages/Status.tsx';
import { mount } from './mount.tsx';

mount(
  <HubProvider>
    <Status />
  </HubProvider>,
);
