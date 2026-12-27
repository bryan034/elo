import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, test, vi } from 'vitest';
import { ApiError } from '@/lib/api/profile';
import { LEGAL_VERSIONS } from '@/features/legal/documents';
import { WorkspaceGuard } from './workspace-guard';
const replace = vi.hoisted(() => vi.fn());
const acceptLegal = vi.hoisted(() => vi.fn());
const refreshSession = vi.hoisted(() => vi.fn());
const signOut = vi.hoisted(() => vi.fn());
const session = vi.hoisted(() => ({ gated: false }));
vi.mock('@/lib/api/legal', () => ({ acceptLegal }));
let developmentToolsEnabled = false; let complete = true;
vi.mock('next/navigation', () => ({ usePathname: () => '/onboarding/preview', useRouter: () => ({ replace }) }));
vi.mock('@/features/profile/profile-provider', () => ({ useProfile: () => ({ developmentToolsEnabled, account: { id: 'synthetic', account_type: 'free', legal_acceptance_required: session.gated }, token: 'synthetic', legalVersions: { terms_version: 'synthetic-server-terms', privacy_version: 'synthetic-server-privacy' }, refreshSession, signOut, paymentsEnabled: true, forgetDeletedAccount: vi.fn(), profile: { onboarding_complete: complete }, loading: false, configError: '', loadError: '' }) }));
beforeEach(() => { replace.mockReset(); acceptLegal.mockReset(); refreshSession.mockReset(); signOut.mockReset(); session.gated = false; developmentToolsEnabled = false; complete = true; });
test('production cannot render the preview even through a direct URL or browser flag', async () => {
  localStorage.setItem('development_tools_enabled','true');
  render(<WorkspaceGuard><p>Preview content</p></WorkspaceGuard>);
  await waitFor(() => expect(replace).toHaveBeenCalledWith('/profile'));
  expect(screen.queryByText('Preview content')).not.toBeInTheDocument();
});
test('development permits preview for completed profiles', () => {
  developmentToolsEnabled = true; render(<WorkspaceGuard><p>Preview content</p></WorkspaceGuard>);
  expect(screen.getByText('Preview content')).toBeInTheDocument(); expect(replace).not.toHaveBeenCalled();
});
test('unfinished users continue real onboarding instead of previewing', async () => {
  developmentToolsEnabled = true; complete = false; render(<WorkspaceGuard><p>Preview content</p></WorkspaceGuard>);
  await waitFor(() => expect(replace).toHaveBeenCalledWith('/onboarding'));
  expect(screen.queryByText('Preview content')).not.toBeInTheDocument();
});
test('inside the workspace shell the check shows a page-shaped placeholder, not a second main region', async () => {
  const { container } = render(<WorkspaceGuard inShell><p>Preview content</p></WorkspaceGuard>);
  expect(container.querySelector('main')).toBeNull();
  expect(screen.getByRole('status', { name: 'Checking your session and setup…' })).toBeInTheDocument();
  expect(container.querySelector('.skeleton-line')).not.toBeNull();
  await waitFor(() => expect(replace).toHaveBeenCalledWith('/profile'));
});

function tick(title: string, box: RegExp) {
  fireEvent.click(screen.getByRole('button', { name: title }));
  fireEvent.click(screen.getByRole('button', { name: 'Done' }));
  fireEvent.click(screen.getByRole('checkbox', { name: box }));
}
test('changed terms replace the workspace and record the versions shown, not the versions the server reports', async () => {
  session.gated = true; acceptLegal.mockResolvedValue({});
  render(<WorkspaceGuard><p>Preview content</p></WorkspaceGuard>);
  expect(screen.getByRole('heading', { name: 'Agree to our terms.' })).toBeInTheDocument();
  expect(screen.queryByText('Preview content')).not.toBeInTheDocument();
  expect(screen.getAllByRole('checkbox')).toHaveLength(2);
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); };
  fireEvent.click(screen.getByRole('button', { name: 'Delete account' }));
  expect(screen.getByRole('heading', { name: 'Delete your account?' })).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Keep my account' }));
  expect(replace).not.toHaveBeenCalled();
  const proceed = screen.getByRole('button', { name: 'Continue to elo' });
  expect(proceed).toBeDisabled();
  tick('Terms of Service', /13 or older/);
  expect(proceed).toBeDisabled();
  tick('Privacy Policy', /I have read the Privacy Policy/);
  fireEvent.click(proceed);
  await waitFor(() => expect(refreshSession).toHaveBeenCalled());
  expect(acceptLegal).toHaveBeenCalledWith('synthetic', LEGAL_VERSIONS);
});
test('a rejected acceptance is explained and the gate stays', async () => {
  session.gated = true; acceptLegal.mockRejectedValue(new ApiError('These documents changed. Reload to read the latest versions.', 409));
  render(<WorkspaceGuard><p>Preview content</p></WorkspaceGuard>);
  tick('Terms of Service', /13 or older/);
  tick('Privacy Policy', /I have read the Privacy Policy/);
  fireEvent.click(screen.getByRole('button', { name: 'Continue to elo' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('These documents changed. Reload to read the latest versions.');
  expect(refreshSession).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
  expect(signOut).toHaveBeenCalled();
});
