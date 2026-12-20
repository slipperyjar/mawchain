/** Discovery icon of the provider (02 §5): the wallet insignia ("ammo pouch", 03 §4) as a data URL. */
import { insigniaSvg } from '@degen/ui/insignia';

export const PROVIDER_ICON_DATA_URL = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(
  insigniaSvg('wallet', { size: 96 }),
)}`;
