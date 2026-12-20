import type { Meta, StoryObj } from '@storybook/react-vite';
import { useState } from 'react';
import { Button } from '../components/Button';
import { Modal, Popover, Sheet, Tooltip } from '../components/overlay';

const meta: Meta = { title: 'Base/Overlays' };
export default meta;

function Demo() {
  const [modal, setModal] = useState(false);
  const [sheet, setSheet] = useState(false);
  return (
    <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
      <Tooltip content="maw1qx8kz0t6v4rj3m5yl2w9c8n7p6e5d4s3k9p4">
        <Button variant="secondary">Hover for tooltip</Button>
      </Tooltip>
      <Popover label="Settings" trigger={<Button variant="secondary">Popover</Button>}>
        {(close) => (
          <div style={{ padding: 12, display: 'grid', gap: 8 }}>
            <span className="dg-mark">[ SETTINGS ]</span>
            <p style={{ margin: 0, color: 'var(--bone-dim)' }}>Short field note.</p>
            <Button size="sm" onClick={close}>
              Close
            </Button>
          </div>
        )}
      </Popover>
      <Button variant="primary" onClick={() => setModal(true)}>
        Open modal
      </Button>
      <Button variant="secondary" onClick={() => setSheet(true)}>
        Open sheet
      </Button>
      <Modal
        open={modal}
        onClose={() => setModal(false)}
        eyebrow="[ CONFIRM ]"
        title="Deploy coin"
        description="Creates the token on the bonding curve. Testnet only."
        footer={
          <>
            <Button variant="ghost" onClick={() => setModal(false)}>
              Cancel
            </Button>
            <Button variant="primary" onClick={() => setModal(false)}>
              Deploy coin
            </Button>
          </>
        }
      >
        <p style={{ margin: 0 }}>Name, ticker and image are final after deploy.</p>
      </Modal>
      <Sheet open={sheet} onClose={() => setSheet(false)} title="Trade TRNCH" eyebrow="[ UNIT-03 ]">
        <p style={{ margin: 0 }}>Bottom sheet for mobile trade panels.</p>
      </Sheet>
    </div>
  );
}

export const Comfort: StoryObj = { render: () => <Demo />, parameters: { density: 'comfort' } };
export const Dense: StoryObj = { render: () => <Demo />, parameters: { density: 'dense' } };
export const ModalOpen: StoryObj = {
  tags: ['visual'],
  render: () => (
    <Modal
      open
      onClose={() => undefined}
      eyebrow="[ CONFIRM ]"
      title="Claim name"
      description="anon.degen for 1 year."
      footer={<Button variant="primary">Claim name</Button>}
    >
      <p style={{ margin: 0 }}>Renew any time before expiry.</p>
    </Modal>
  ),
};
