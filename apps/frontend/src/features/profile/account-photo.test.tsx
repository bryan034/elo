import { render } from '@testing-library/react';
import { expect, test } from 'vitest';
import { AccountAvatar, initialOf } from './account-photo';

test('the initial is the first letter of the display name in capitals', () => {
 expect(initialOf('  alex tan')).toBe('A');
 expect(initialOf('émile')).toBe('É');
 expect(initialOf('')).toBe('');
 expect(initialOf(undefined)).toBe('');
});

test('a saved photo replaces the initial', () => {
 const initial = render(<AccountAvatar name="sam lee" photo={null}/>);
 expect(initial.container.querySelector('.avatar')).toHaveTextContent('S');
 const photo = render(<AccountAvatar name="sam lee" photo="data:image/jpeg;base64,AAAA"/>);
 expect(photo.container.querySelector('img.avatar')).toHaveAttribute('src', 'data:image/jpeg;base64,AAAA');
});
