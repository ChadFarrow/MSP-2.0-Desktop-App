import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '../../test/utils';
import { ModalWrapper } from './ModalWrapper';

describe('ModalWrapper', () => {
  const title = 'Test Modal';
  const content = 'Modal content here';

  it('renders nothing when isOpen is false', () => {
    const onClose = vi.fn();
    render(
      <ModalWrapper isOpen={false} onClose={onClose} title={title}>
        <p>{content}</p>
      </ModalWrapper>
    );

    expect(screen.queryByText(title)).not.toBeInTheDocument();
    expect(screen.queryByText(content)).not.toBeInTheDocument();
  });

  it('renders modal when isOpen is true', () => {
    const onClose = vi.fn();
    render(
      <ModalWrapper isOpen={true} onClose={onClose} title={title}>
        <p>{content}</p>
      </ModalWrapper>
    );

    expect(screen.getByText(title)).toBeInTheDocument();
    expect(screen.getByText(content)).toBeInTheDocument();
  });

  it('calls onClose when close button is clicked', () => {
    const onClose = vi.fn();
    render(
      <ModalWrapper isOpen={true} onClose={onClose} title={title}>
        <p>{content}</p>
      </ModalWrapper>
    );

    const closeButton = screen.getByRole('button');
    fireEvent.click(closeButton);

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('calls onClose when overlay is clicked', () => {
    const onClose = vi.fn();
    render(
      <ModalWrapper isOpen={true} onClose={onClose} title={title}>
        <p>{content}</p>
      </ModalWrapper>
    );

    const overlay = document.querySelector('.modal-overlay');
    fireEvent.click(overlay!);

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('does not call onClose when modal content is clicked', () => {
    const onClose = vi.fn();
    render(
      <ModalWrapper isOpen={true} onClose={onClose} title={title}>
        <p>{content}</p>
      </ModalWrapper>
    );

    const modal = document.querySelector('.modal');
    fireEvent.click(modal!);

    expect(onClose).not.toHaveBeenCalled();
  });

  it('calls onClose when Escape key is pressed', () => {
    const onClose = vi.fn();
    render(
      <ModalWrapper isOpen={true} onClose={onClose} title={title}>
        <p>{content}</p>
      </ModalWrapper>
    );

    fireEvent.keyDown(document, { key: 'Escape' });

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('does not respond to Escape when closed', () => {
    const onClose = vi.fn();
    render(
      <ModalWrapper isOpen={false} onClose={onClose} title={title}>
        <p>{content}</p>
      </ModalWrapper>
    );

    fireEvent.keyDown(document, { key: 'Escape' });

    expect(onClose).not.toHaveBeenCalled();
  });

  it('renders footer when provided', () => {
    const onClose = vi.fn();
    const footerContent = 'Footer buttons';
    render(
      <ModalWrapper
        isOpen={true}
        onClose={onClose}
        title={title}
        footer={<div>{footerContent}</div>}
      >
        <p>{content}</p>
      </ModalWrapper>
    );

    expect(screen.getByText(footerContent)).toBeInTheDocument();
  });

  it('does not render footer section when not provided', () => {
    const onClose = vi.fn();
    render(
      <ModalWrapper isOpen={true} onClose={onClose} title={title}>
        <p>{content}</p>
      </ModalWrapper>
    );

    expect(document.querySelector('.modal-footer')).not.toBeInTheDocument();
  });

  it('applies custom className', () => {
    const onClose = vi.fn();
    render(
      <ModalWrapper
        isOpen={true}
        onClose={onClose}
        title={title}
        className="custom-modal"
      >
        <p>{content}</p>
      </ModalWrapper>
    );

    const modal = document.querySelector('.modal');
    expect(modal).toHaveClass('custom-modal');
  });

  it('applies custom style to overlay', () => {
    const onClose = vi.fn();
    render(
      <ModalWrapper
        isOpen={true}
        onClose={onClose}
        title={title}
        style={{ zIndex: 9999 }}
      >
        <p>{content}</p>
      </ModalWrapper>
    );

    const overlay = document.querySelector('.modal-overlay');
    expect(overlay).toHaveStyle({ zIndex: '9999' });
  });

  it('supports ReactNode as title', () => {
    const onClose = vi.fn();
    render(
      <ModalWrapper
        isOpen={true}
        onClose={onClose}
        title={<span data-testid="custom-title">Custom Title</span>}
      >
        <p>{content}</p>
      </ModalWrapper>
    );

    expect(screen.getByTestId('custom-title')).toBeInTheDocument();
  });

  it('exposes dialog semantics and an accessibly named close button', () => {
    const onClose = vi.fn();
    render(
      <ModalWrapper isOpen={true} onClose={onClose} title={title}>
        <p>{content}</p>
      </ModalWrapper>
    );

    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Close' })).toBeInTheDocument();
  });

  it('moves focus into the modal when opened', () => {
    const onClose = vi.fn();
    render(
      <ModalWrapper isOpen={true} onClose={onClose} title={title}>
        <p>{content}</p>
      </ModalWrapper>
    );

    expect(document.activeElement).toBe(screen.getByRole('dialog'));
  });

  it('wraps Tab focus from the last focusable element back to the first', () => {
    const onClose = vi.fn();
    render(
      <ModalWrapper
        isOpen={true}
        onClose={onClose}
        title={title}
        footer={<button>Confirm</button>}
      >
        <p>{content}</p>
      </ModalWrapper>
    );

    const closeButton = screen.getByRole('button', { name: 'Close' });
    const confirmButton = screen.getByRole('button', { name: 'Confirm' });

    confirmButton.focus();
    fireEvent.keyDown(document, { key: 'Tab' });
    expect(document.activeElement).toBe(closeButton);
  });

  it('wraps Shift+Tab focus from the first focusable element back to the last', () => {
    const onClose = vi.fn();
    render(
      <ModalWrapper
        isOpen={true}
        onClose={onClose}
        title={title}
        footer={<button>Confirm</button>}
      >
        <p>{content}</p>
      </ModalWrapper>
    );

    const closeButton = screen.getByRole('button', { name: 'Close' });
    const confirmButton = screen.getByRole('button', { name: 'Confirm' });

    closeButton.focus();
    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(confirmButton);
  });

  // Safari and the app's web view give no Tab stop to a box that only scrolls.
  it('lets the keys scroll a long text, and adds no Tab stop to a short one or beside a control', () => {
    const heights = (scroll: number) => {
      vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(scroll);
      vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(100);
    };
    const show = (children: React.ReactNode) => (
      <ModalWrapper isOpen={true} onClose={vi.fn()} title={title}>{children}</ModalWrapper>
    );
    heights(500);
    const { rerender } = render(show(<p>{content}</p>));
    const box = screen.getByText(content).parentElement!;
    expect(box).toHaveAttribute('tabindex', '0');

    rerender(show(<><p>{content}</p><input aria-label="Name" /></>));
    expect(box).not.toHaveAttribute('tabindex');

    rerender(show(<p>{content}</p>));
    expect(box).toHaveAttribute('tabindex', '0');
    heights(80);
    fireEvent(window, new Event('resize'));
    expect(box).not.toHaveAttribute('tabindex');
    vi.restoreAllMocks();
  });
});
