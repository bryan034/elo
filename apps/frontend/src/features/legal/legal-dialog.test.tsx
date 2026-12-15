import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { LegalDialog } from './legal-dialog';
import { legalDocuments, type LegalDocumentId } from './documents';

vi.mock('@/features/profile/profile-provider', () => ({ useProfile: () => ({ legalVersions: { terms_version: 'terms-synthetic', privacy_version: 'privacy-synthetic' } }) }));
const onClose = vi.fn();
beforeEach(() => onClose.mockReset());

it.each<LegalDocumentId>(['terms', 'privacy'])('shows the whole %s document in a large modal with its version and full page', doc => {
 render(<LegalDialog doc={doc} onClose={onClose}/>);
 const dialog = screen.getByRole('dialog', { name: legalDocuments[doc].title });
 expect(dialog).toHaveAttribute('aria-modal', 'true');
 expect(dialog).toHaveClass('legal-dialog');
 expect(dialog).toHaveTextContent(`Version ${doc}-synthetic · Last updated 15 December 2026`);
 for (const { heading } of legalDocuments[doc].sections) expect(screen.getByRole('heading', { name: heading })).toBeInTheDocument();
 expect(dialog).toHaveTextContent('Free and Premium plans stay, but Premium cannot be bought during the beta.');
 expect(dialog).not.toHaveTextContent('**');
 const full = screen.getByRole('link', { name: 'Open full page' });
 expect(full).toHaveAttribute('href', `/${doc}`);
 expect(full).toHaveAttribute('target', '_blank');
});

it('closes on Escape, the cross and Done', () => {
 render(<LegalDialog doc="terms" onClose={onClose}/>);
 fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
 fireEvent.click(screen.getByRole('button', { name: 'Close' }));
 fireEvent.click(screen.getByRole('button', { name: 'Done' }));
 expect(onClose).toHaveBeenCalledTimes(3);
});

it('keeps focus inside and returns it when closed', () => {
 const opener = document.body.appendChild(document.createElement('button'));
 opener.focus();
 const view = render(<LegalDialog doc="privacy" onClose={onClose}/>);
 const close = screen.getByRole('button', { name: 'Close' });
 const done = screen.getByRole('button', { name: 'Done' });
 expect(close).toHaveFocus();
 fireEvent.keyDown(close, { key: 'Tab', shiftKey: true });
 expect(done).toHaveFocus();
 fireEvent.keyDown(done, { key: 'Tab' });
 expect(close).toHaveFocus();
 view.unmount();
 expect(opener).toHaveFocus();
 opener.remove();
});
