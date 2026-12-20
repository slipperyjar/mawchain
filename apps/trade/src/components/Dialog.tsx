/** Modal on desktop, bottom sheet on mobile (03 §10): same props as the kit's Modal. */
import { Modal, Sheet, useIsMobile, type ModalProps } from '@degen/ui';

export function Dialog(props: ModalProps) {
  const mobile = useIsMobile();
  return mobile ? <Sheet {...props} /> : <Modal {...props} />;
}
