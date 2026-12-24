import { act, render, renderHook } from '@testing-library/react';
import { expect, test, vi } from 'vitest';
import { loadMemberProfile, type MemberProfile } from '@/lib/api/socials';
import { AccountAvatar, initialOf, rememberAccountPhoto, useAccountPhoto } from './account-photo';

vi.mock('@/lib/api/socials', () => ({ loadMemberProfile: vi.fn() }));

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

test('a delayed initial profile read cannot restore a removed avatar', async () => {
 const initial = Promise.withResolvers<MemberProfile>();
 vi.mocked(loadMemberProfile).mockReturnValueOnce(initial.promise);
 const { result } = renderHook(() => useAccountPhoto('synthetic-session'));
 expect(loadMemberProfile).toHaveBeenCalledWith('synthetic-session');

 act(() => rememberAccountPhoto('synthetic-session', null));
 await act(async () => {
  initial.resolve({
   id: 'member_1', name: 'Sam', headline: '', experiences: [], version: 1,
   photo: 'data:image/jpeg;base64,AAAA', discoverable: false,
  });
 });
 expect(result.current).toBeNull();
});
