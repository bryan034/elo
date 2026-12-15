import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { expect, it, vi } from 'vitest';
import { LegalConsent, NO_CONSENT } from './legal-consent';

vi.mock('@/features/profile/profile-provider', () => ({ useProfile: () => ({}) }));

function Form() {
 const [consent, setConsent] = useState(NO_CONSENT);
 return <LegalConsent value={consent} onChange={setConsent}/>;
}

it('lets each box be ticked without opening its document', () => {
 render(<Form/>);
 const terms = screen.getByRole('checkbox', { name: /13 or older/ });
 const privacy = screen.getByRole('checkbox', { name: /I have read the Privacy Policy/ });
 expect(terms).toBeEnabled();
 expect(privacy).toBeEnabled();
 expect(privacy).not.toHaveAccessibleDescription();
 fireEvent.click(privacy);
 expect(privacy).toBeChecked();
 expect(terms).not.toBeChecked();
 fireEvent.click(screen.getByRole('button', { name: 'Terms of Service' }));
 expect(screen.getByRole('dialog', { name: 'Terms of Service' })).toBeInTheDocument();
 fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
 expect(screen.getByRole('button', { name: 'Terms of Service' })).toHaveFocus();
 expect(terms).not.toBeChecked();
});
