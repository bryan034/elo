import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { expect, it, vi } from 'vitest';
import { LegalConsent, NO_CONSENT } from './legal-consent';

vi.mock('@/features/profile/profile-provider', () => ({ useProfile: () => ({}) }));

function Form() {
 const [consent, setConsent] = useState(NO_CONSENT);
 return <LegalConsent value={consent} onChange={setConsent}/>;
}

it('locks each box until its own document has been opened, without ticking it', () => {
 render(<Form/>);
 const terms = screen.getByRole('checkbox', { name: /13 or older/ });
 const privacy = screen.getByRole('checkbox', { name: /I have read the Privacy Policy/ });
 expect(screen.getAllByRole('checkbox')).toHaveLength(2);
 expect(terms).toBeDisabled();
 expect(terms).toHaveAccessibleDescription('Open the Terms of Service to tick this box.');
 expect(privacy).toHaveAccessibleDescription('Open the Privacy Policy to tick this box.');
 fireEvent.click(screen.getByRole('button', { name: 'Privacy Policy' }));
 expect(screen.getByRole('dialog', { name: 'Privacy Policy' })).toBeInTheDocument();
 expect(privacy).toBeDisabled();
 fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
 expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
 expect(screen.getByRole('button', { name: 'Privacy Policy' })).toHaveFocus();
 expect(privacy).toBeEnabled();
 expect(privacy).not.toBeChecked();
 expect(privacy).not.toHaveAccessibleDescription();
 expect(terms).toBeDisabled();
 fireEvent.click(privacy);
 expect(privacy).toBeChecked();
});
