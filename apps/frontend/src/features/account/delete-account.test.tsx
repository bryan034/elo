import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { DeleteAccount } from './delete-account';
import { Goodbye } from './goodbye';
import { GOODBYE_TOKEN } from '@/lib/api/account';

const api = vi.hoisted(() => ({ deleteAccount: vi.fn(), sendAccountFeedback: vi.fn() }));
const session = vi.hoisted(() => ({ token: 'synthetic', paymentsEnabled: true, forgetDeletedAccount: vi.fn(),
 account: { account_type: 'free' as 'free' | 'premium' } }));
vi.mock('@/lib/api/account', async original => ({ ...await original<object>(), ...api }));
vi.mock('@/features/profile/profile-provider', () => ({ useProfile: () => session }));

beforeEach(() => {
 vi.clearAllMocks(); sessionStorage.clear(); session.account = { account_type: 'free' };
 HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); };
});

function openDialog() {
 render(<DeleteAccount />);
 fireEvent.click(screen.getByRole('button', { name: 'Delete account' }));
}

it('deletes only after DELETE is typed, and offers a retry when it fails', async () => {
 api.deleteAccount.mockRejectedValueOnce(new Error('We couldn’t finish deleting your account.'))
  .mockResolvedValueOnce({ feedback_token: 'receipt' });
 openDialog();
 const confirm = screen.getByRole('button', { name: 'Delete forever' });
 expect(confirm).toBeDisabled();
 expect(screen.queryByText(/Premium ends/)).toBeNull();
 fireEvent.change(screen.getByLabelText(/to confirm/), { target: { value: 'DELETE' } });
 fireEvent.click(confirm);
 expect(await screen.findByRole('alert')).toHaveTextContent('couldn’t finish deleting');
 expect(session.forgetDeletedAccount).not.toHaveBeenCalled();
 fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
 await vi.waitFor(() => expect(session.forgetDeletedAccount).toHaveBeenCalledExactlyOnceWith('receipt'));
});

it('keeps the account when the person backs out', () => {
 openDialog();
 fireEvent.click(screen.getByRole('button', { name: 'Keep my account' }));
 expect(screen.queryByRole('alertdialog')).toBeNull();
 expect(api.deleteAccount).not.toHaveBeenCalled();
});

it('warns Premium accounts what they lose', () => {
 session.account = { account_type: 'premium' };
 openDialog();
 expect(screen.getByText(/Premium ends immediately/)).toBeVisible();
});

it('thanks the person with Pip and sends their feedback once', async () => {
 sessionStorage.setItem(GOODBYE_TOKEN, 'receipt');
 api.sendAccountFeedback.mockResolvedValue({ ok: true });
 render(<Goodbye />);
 expect(screen.getByRole('img', { name: 'Pip holding a thank you sign' })).toBeVisible();
 fireEvent.change(await screen.findByRole('textbox'), { target: { value: ' Too many steps. ' } });
 fireEvent.click(screen.getByRole('button', { name: 'Send feedback' }));
 expect(await screen.findByText(/Thanks for your feedback/)).toBeVisible();
 expect(api.sendAccountFeedback).toHaveBeenCalledExactlyOnceWith('receipt', 'Too many steps.');
 expect(sessionStorage.getItem(GOODBYE_TOKEN)).toBeNull();
 expect(screen.queryByRole('textbox')).toBeNull();
});

it('only says thanks when there is nothing to attach feedback to', () => {
 render(<Goodbye />);
 expect(screen.getByRole('heading', { name: 'Thanks for using elo!' })).toBeVisible();
 expect(screen.queryByRole('textbox')).toBeNull();
});
