import { render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { Expert, ExpertApplication, SocialsWorkspace } from '@/lib/api/socials';
import { ExpertApplicationPage } from './expert-application';
import { ExpertListing } from './expert-listing';
import { NetworkContext } from './network-context';
import { ExpertCard } from './network-people';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@/features/profile/profile-provider', () => ({
 useProfile: () => ({ account: { id: 'host', name: 'Alex' }, token: 'synthetic-session-token', profile: {} }),
}));
afterEach(() => vi.unstubAllGlobals());

const skills = [{ id: 'language.sql', name: 'SQL' }];
const expert: Expert = {
 id: 'expert', name: 'Alex Tan', role: 'Data analyst', organisation: 'Example Studio', field: 'Data',
 bio: 'I can review SQL projects.', skills, years_experience: 4, linkedin_url: 'https://www.linkedin.com/in/example-alex',
 verified: true, accepting: true, open_slots: 2,
};
const contacts = { qualification: 'Private certificate', work_email: 'alex@example.test', mobile: '+6580000000' };
const data: SocialsWorkspace = {
 access: 'enabled', operator: false, members: [], saved_members: [], connected_members: [], goal_company: null, goal_role: null,
 goal_available: false, recommendations: [], saved_expert_ids: [], connections: [], incoming: [], experts: [expert],
 recommendation: null, bookings: [], expert_inbox: true, expert_application_status: 'approved',
};
const network = { data, token: 'synthetic-session-token', tab: 'expert' as const, refresh: vi.fn(), refreshInbox: vi.fn(), book: vi.fn() };

it('shows the LinkedIn URL only on the member side of the review and keeps email confirmation private', async () => {
 const application: ExpertApplication = {
  status: 'draft', version: 3, email_verified: true, challenge: null, reason: null, skills,
  details: {
   ...contacts, name: expert.name, role: expert.role, organisation: expert.organisation, field: expert.field,
   bio: expert.bio, linkedin_url: expert.linkedin_url, years_experience: 4, skill_ids: [skills[0].id], custom_skills: [],
  },
 };
 vi.stubGlobal('fetch', vi.fn(async () => Response.json(application)));
 render(<ExpertApplicationPage/>);
 const preview = await screen.findByRole('complementary', { name: 'What members will see' });
 const privateDetails = screen.getByRole('region', { name: 'Private details' });
 expect(within(preview).getByRole('link')).toHaveAttribute('href', expert.linkedin_url);
 expect(preview).toHaveTextContent('Members can open your LinkedIn profile from your expert listing.');
 expect(preview).not.toHaveTextContent(/reviewed by elo|verified/i);
 expect(privateDetails).not.toHaveTextContent(/linkedin/i);
 expect(privateDetails).toHaveTextContent('Email verified');
 for (const value of Object.values(contacts)) {
  expect(privateDetails).toHaveTextContent(value);
  expect(preview).not.toHaveTextContent(value);
 }
 expect(fetch).toHaveBeenCalledTimes(1);
});

it.each([
 { status: 'approved', verified: true, accepting: true, photo: 'data:image/jpeg;base64,AA==' },
 { status: 'listed', verified: false, accepting: true, photo: null },
 { status: 'inactive', verified: true, accepting: false, photo: null },
] as const)('keeps $status listing review, photo and availability independent', async ({ status, verified, accepting, photo }) => {
 const listing = { active: status !== 'inactive', version: 1, weekly: null, skills, expert: { ...expert, verified, accepting, photo } };
 vi.stubGlobal('fetch', vi.fn(async () => Response.json(listing)));
 render(<NetworkContext value={{ ...network, data: { ...data, expert_application_status: status } }}>
  <ExpertListing reload={vi.fn()}>{null}</ExpertListing>
 </NetworkContext>);
 const summary = within(await screen.findByRole('complementary', { name: 'Your expert listing' }));
 expect(summary.getByText(accepting ? 'Open to requests' : 'Listing paused')).toBeVisible();
 const badge = summary.queryByRole('img', { name: 'Application reviewed by elo' });
 if (verified) expect(badge).toHaveTextContent('Application reviewed by elo');
 else expect(badge).toBeNull();
 if (photo) expect(summary.getByAltText('')).toHaveAttribute('src', photo);
 else expect(summary.getByText('AT')).toBeVisible();
 expect(summary.getByRole('link', { name: 'Manage Network photo' })).toHaveAttribute('href', '/chats-socials/profile');
 expect(fetch).toHaveBeenCalledTimes(1);
});

it('shows the compact review label without exposing private application fields on a directory card', () => {
 const person = { ...expert, ...contacts };
 render(<NetworkContext value={network}><ExpertCard expert={person}/></NetworkContext>);
 const card = screen.getByRole('article');
 expect(within(card).getByRole('img', { name: 'Reviewed by elo' })).toHaveTextContent('Reviewed by elo');
 for (const value of Object.values(contacts)) expect(card).not.toHaveTextContent(value);
});
