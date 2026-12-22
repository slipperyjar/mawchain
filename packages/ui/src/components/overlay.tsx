import {
  FloatingFocusManager,
  FloatingOverlay,
  FloatingPortal,
  autoUpdate,
  flip,
  offset,
  shift,
  useClick,
  useDismiss,
  useFloating,
  useFocus,
  useHover,
  useInteractions,
  useMergeRefs,
  useRole,
  type Placement,
} from '@floating-ui/react';
import { X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import {
  cloneElement,
  isValidElement,
  useId,
  useState,
  type ReactElement,
  type ReactNode,
  type Ref,
} from 'react';
import { useReducedMotion } from '../hooks/useReducedMotion';
import { cn } from '../lib/cn';
import { unbracket } from '../lib/label';
import { MOTION } from '../tokens';
import { IconButton } from './Button';

type AnyProps = Record<string, unknown> & { ref?: Ref<unknown> };

function asTrigger(
  child: ReactNode,
  setRef: (node: HTMLElement | null) => void,
  getProps: (p?: Record<string, unknown>) => Record<string, unknown>,
  className = 'dg-trigger',
): ReactNode {
  if (isValidElement<AnyProps>(child)) {
    return <TriggerClone child={child} setRef={setRef} getProps={getProps} />;
  }
  return (
    <span ref={setRef} className={className} tabIndex={0} {...getProps()}>
      {child}
    </span>
  );
}

function TriggerClone({
  child,
  setRef,
  getProps,
}: {
  child: ReactElement<AnyProps>;
  setRef: (node: HTMLElement | null) => void;
  getProps: (p?: Record<string, unknown>) => Record<string, unknown>;
}) {
  const ref = useMergeRefs([setRef, child.props.ref as Ref<HTMLElement> | undefined]);
  return cloneElement(child, { ...getProps(child.props), ref });
}

// ---------------------------------------------------------------------------------------------

export interface TooltipProps {
  content: ReactNode;
  children: ReactNode;
  side?: Placement;
  /** open delay, ms */
  delay?: number;
  /** disables the tooltip (renders children only) */
  disabled?: boolean;
}

/** Hover/focus tooltip. Full values, absolute times and full addresses live here (03 §6). */
export function Tooltip({ content, children, side = 'top', delay = 250, disabled }: TooltipProps) {
  const [open, setOpen] = useState(false);
  const { refs, floatingStyles, context } = useFloating({
    open,
    onOpenChange: setOpen,
    placement: side,
    whileElementsMounted: autoUpdate,
    middleware: [offset(6), flip({ padding: 8 }), shift({ padding: 8 })],
  });
  const { getReferenceProps, getFloatingProps } = useInteractions([
    useHover(context, { delay: { open: delay, close: 0 }, move: false, enabled: !disabled }),
    useFocus(context, { enabled: !disabled }),
    useDismiss(context),
    useRole(context, { role: 'tooltip' }),
  ]);
  if (disabled || content === null || content === undefined || content === '')
    return <>{children}</>;
  return (
    <>
      {asTrigger(children, refs.setReference, getReferenceProps)}
      <FloatingPortal>
        {open && (
          <div
            ref={refs.setFloating}
            style={floatingStyles}
            className="dg-tooltip"
            {...getFloatingProps()}
          >
            {content}
          </div>
        )}
      </FloatingPortal>
    </>
  );
}

// ---------------------------------------------------------------------------------------------

export interface PopoverProps {
  /** element that toggles the popover (button) */
  trigger: ReactElement;
  /** content; receives `close` */
  children: ReactNode | ((close: () => void) => ReactNode);
  side?: Placement;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** accessible name of the dialog */
  label: string;
  className?: string;
  /** role of the floating element: dialog (default) or menu */
  role?: 'dialog' | 'menu';
}

/** Click popover with focus management and Esc/outside dismissal. */
export function Popover({
  trigger,
  children,
  side = 'bottom-end',
  open: openProp,
  onOpenChange,
  label,
  className,
  role = 'dialog',
}: PopoverProps) {
  const [inner, setInner] = useState(false);
  const open = openProp ?? inner;
  const setOpen = (v: boolean) => {
    if (openProp === undefined) setInner(v);
    onOpenChange?.(v);
  };
  const { refs, floatingStyles, context } = useFloating({
    open,
    onOpenChange: setOpen,
    placement: side,
    whileElementsMounted: autoUpdate,
    middleware: [offset(6), flip({ padding: 8 }), shift({ padding: 8 })],
  });
  const { getReferenceProps, getFloatingProps } = useInteractions([
    useClick(context),
    useDismiss(context),
    useRole(context, { role }),
  ]);
  const close = () => setOpen(false);
  return (
    <>
      {asTrigger(trigger, refs.setReference, getReferenceProps)}
      <FloatingPortal>
        {open && (
          <FloatingFocusManager context={context} modal={false} initialFocus={-1}>
            <div
              ref={refs.setFloating}
              style={floatingStyles}
              aria-label={label}
              className={cn('dg-popover', className)}
              {...getFloatingProps()}
            >
              {typeof children === 'function' ? children(close) : children}
            </div>
          </FloatingFocusManager>
        )}
      </FloatingPortal>
    </>
  );
}

// ---------------------------------------------------------------------------------------------

export interface ModalProps {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  /** small mono label above the title, e.g. "Step 2 of 3" or "Confirm" */
  eyebrow?: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
  /** sticky footer (actions) */
  footer?: ReactNode;
  size?: 'sm' | 'md' | 'lg';
  /** block Esc / outside click (e.g. while a tx is signing) */
  dismissible?: boolean;
  className?: string;
}

function useDialog(open: boolean, onClose: () => void, dismissible: boolean) {
  const { refs, context } = useFloating({
    open,
    onOpenChange: (v) => {
      if (!v) onClose();
    },
  });
  const { getFloatingProps } = useInteractions([
    useDismiss(context, { enabled: dismissible, outsidePressEvent: 'mousedown' }),
    useRole(context, { role: 'dialog' }),
  ]);
  return { refs, context, getFloatingProps };
}

/** Centered dialog with crate corners; focus trapped, scroll locked, Esc closes. */
export function Modal({
  open,
  onClose,
  title,
  eyebrow,
  description,
  children,
  footer,
  size = 'md',
  dismissible = true,
  className,
}: ModalProps) {
  const reduce = useReducedMotion();
  const ids = useId().replace(/:/g, '');
  const { refs, context, getFloatingProps } = useDialog(open, onClose, dismissible);
  return (
    <FloatingPortal>
      <AnimatePresence>
        {open && (
          <FloatingOverlay lockScroll className="dg-overlay">
            <motion.div
              className="dg-overlay__scrim"
              initial={{ opacity: reduce ? 1 : 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: reduce ? 0 : MOTION.panel / 1000 }}
            />
            <FloatingFocusManager context={context} modal>
              <motion.div
                ref={refs.setFloating}
                aria-labelledby={`${ids}-title`}
                aria-describedby={description ? `${ids}-desc` : undefined}
                className={cn('dg-modal', `dg-modal--${size}`, className)}
                initial={reduce ? false : { opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={reduce ? { opacity: 0 } : { opacity: 0, y: 8 }}
                transition={{ duration: reduce ? 0 : MOTION.panel / 1000, ease: MOTION.easeArray }}
                {...getFloatingProps()}
              >
                <DialogHeader
                  titleId={`${ids}-title`}
                  title={title}
                  eyebrow={eyebrow}
                  onClose={onClose}
                  closable={dismissible}
                />
                {description && (
                  <p id={`${ids}-desc`} className="dg-modal__desc">
                    {description}
                  </p>
                )}
                {children !== undefined && <div className="dg-modal__body">{children}</div>}
                {footer && <div className="dg-modal__footer">{footer}</div>}
              </motion.div>
            </FloatingFocusManager>
          </FloatingOverlay>
        )}
      </AnimatePresence>
    </FloatingPortal>
  );
}

function DialogHeader({
  titleId,
  title,
  eyebrow,
  onClose,
  closable,
}: {
  titleId: string;
  title: ReactNode;
  eyebrow?: ReactNode;
  onClose: () => void;
  closable: boolean;
}) {
  return (
    <div className="dg-modal__head">
      <div className="dg-modal__titles">
        {eyebrow && <span className="dg-mark">{unbracket(eyebrow)}</span>}
        <h2 id={titleId} className="dg-modal__title">
          {title}
        </h2>
      </div>
      {closable && (
        <IconButton label="Close" size="sm" onClick={onClose}>
          <X size={18} strokeWidth={1.5} />
        </IconButton>
      )}
    </div>
  );
}

export type SheetProps = ModalProps;

/** Bottom sheet for mobile (trade panels, menus): slides up in 240 ms, safe-area aware. */
export function Sheet({
  open,
  onClose,
  title,
  eyebrow,
  description,
  children,
  footer,
  dismissible = true,
  className,
}: SheetProps) {
  const reduce = useReducedMotion();
  const ids = useId().replace(/:/g, '');
  const { refs, context, getFloatingProps } = useDialog(open, onClose, dismissible);
  return (
    <FloatingPortal>
      <AnimatePresence>
        {open && (
          <FloatingOverlay lockScroll className="dg-overlay dg-overlay--sheet">
            <motion.div
              className="dg-overlay__scrim"
              initial={{ opacity: reduce ? 1 : 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: reduce ? 0 : MOTION.sheet / 1000 }}
            />
            <FloatingFocusManager context={context} modal>
              <motion.div
                ref={refs.setFloating}
                aria-labelledby={`${ids}-title`}
                aria-describedby={description ? `${ids}-desc` : undefined}
                className={cn('dg-sheet', className)}
                initial={reduce ? false : { y: '100%' }}
                animate={{ y: 0 }}
                exit={reduce ? { opacity: 0 } : { y: '100%' }}
                transition={{ duration: reduce ? 0 : MOTION.sheet / 1000, ease: MOTION.easeArray }}
                {...getFloatingProps()}
              >
                <span className="dg-sheet__grip" aria-hidden />
                <DialogHeader
                  titleId={`${ids}-title`}
                  title={title}
                  eyebrow={eyebrow}
                  onClose={onClose}
                  closable={dismissible}
                />
                {description && (
                  <p id={`${ids}-desc`} className="dg-modal__desc">
                    {description}
                  </p>
                )}
                {children !== undefined && <div className="dg-sheet__body">{children}</div>}
                {footer && <div className="dg-modal__footer">{footer}</div>}
              </motion.div>
            </FloatingFocusManager>
          </FloatingOverlay>
        )}
      </AnimatePresence>
    </FloatingPortal>
  );
}
