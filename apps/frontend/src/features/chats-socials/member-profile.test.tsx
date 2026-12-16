import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, test, vi } from 'vitest';
import { MemberProfileFields, PreviewCardButton, useMemberProfileEdit } from './member-profile';

const profile = {
 id: 'member_1', name: 'Sam Example', headline: '', photo: null, version: 3, discoverable: false,
 experiences: [{ role: 'Analyst', company: 'Example Bank', dates: '2022 – 2024', description: 'Built reports.' }],
};
const api = vi.hoisted(() => ({ load: vi.fn(), save: vi.fn() }));
vi.mock('@/lib/api/socials', async importOriginal => ({
 ...await importOriginal<typeof import('@/lib/api/socials')>(), loadMemberProfile: api.load, saveMemberProfile: api.save,
}));
vi.mock('@/lib/api/network-experience', () => ({ loadNetworkExperience: async () => ({ experiences: [] }) }));

const rename = vi.fn();

function Harness() {
 const edit = useMemberProfileEdit('token', { name: 'Sam Example', rename });
 return <>
  <PreviewCardButton edit={edit}/>
  <MemberProfileFields edit={edit} variant="rows"/>
  <button type="button" onClick={() => void edit.save()}>Save all</button>
 </>;
}

beforeEach(() => {
 rename.mockReset().mockResolvedValue(undefined);
 api.load.mockReset().mockResolvedValue(profile);
 api.save.mockReset().mockImplementation(async (_token: string, next: typeof profile) => ({ ...next, version: next.version + 1 }));
 HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) { this.setAttribute('open', ''); };
 HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) { this.removeAttribute('open'); };
});

test('shows the card preview only after Preview card is chosen', async () => {
 render(<Harness/>);
 await screen.findByLabelText('Headline');
 expect(screen.queryByRole('dialog')).toBeNull();
 fireEvent.change(screen.getByLabelText('Headline'), { target: { value: 'Analytics lead' } });
 fireEvent.click(screen.getByRole('button', { name: 'Preview card' }));
 const dialog = await screen.findByRole('dialog', { name: 'Preview card' });
 expect(dialog).toHaveTextContent('Analytics lead');
 expect(dialog).toHaveTextContent('Analyst at Example Bank');
 fireEvent.click(screen.getByRole('button', { name: 'Close' }));
 await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
});

test('saves the edited headline against the loaded version', async () => {
 render(<Harness/>);
 fireEvent.change(await screen.findByLabelText('Headline'), { target: { value: 'Analytics lead' } });
 fireEvent.click(screen.getByRole('button', { name: 'Save all' }));
 await waitFor(() => expect(api.save).toHaveBeenCalledTimes(1));
 expect(api.save).toHaveBeenCalledWith('token', expect.objectContaining({ headline: 'Analytics lead', version: 3 }), false);
});

test('needs the 18 or older confirmation before saving a Discover profile', async () => {
 render(<Harness/>);
 fireEvent.click(await screen.findByLabelText('Show my profile in Discover'));
 fireEvent.click(screen.getByRole('button', { name: 'Save all' }));
 expect(await screen.findByRole('alert')).toHaveTextContent('Confirm you are 18 or older');
 expect(api.save).not.toHaveBeenCalled();
 expect(screen.getByLabelText('I confirm I am 18 or older')).toHaveAttribute('aria-invalid', 'true');
 expect(screen.getByRole('alert')).toHaveClass('form-error');
 fireEvent.click(screen.getByLabelText('I confirm I am 18 or older'));
 fireEvent.click(screen.getByRole('button', { name: 'Save all' }));
 await waitFor(() => expect(api.save).toHaveBeenCalledWith('token', expect.objectContaining({ discoverable: true }), true));
});

test('renames the account from the identity card without re-saving an unchanged profile', async () => {
 render(<Harness/>);
 fireEvent.change(await screen.findByLabelText('Display name'), { target: { value: '  Sam Renamed ' } });
 fireEvent.click(screen.getByRole('button', { name: 'Save all' }));
 await waitFor(() => expect(rename).toHaveBeenCalledWith('Sam Renamed'));
 expect(api.save).not.toHaveBeenCalled();
});

test('rejects a blank display name', async () => {
 render(<Harness/>);
 fireEvent.change(await screen.findByLabelText('Display name'), { target: { value: '   ' } });
 fireEvent.click(screen.getByRole('button', { name: 'Save all' }));
 expect(await screen.findByRole('alert')).toHaveTextContent('Enter a display name.');
 expect(rename).not.toHaveBeenCalled();
});
