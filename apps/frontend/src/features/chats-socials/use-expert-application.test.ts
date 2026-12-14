import { expect, it } from 'vitest';
import type { ExpertApplication } from '@/lib/api/socials';
import { detailsOf, initialValues } from './use-expert-application';

function draft(discussion_topics?: string): ExpertApplication {
 return {
  status: 'draft', version: 2, email_verified: false, challenge: null, reason: null,
  skills: [{ id: 'language.sql', name: 'SQL' }],
  details: {
   name: 'Synthetic Member', role: 'Analyst', organisation: 'Studio', field: 'Data',
   bio: 'I help with analytics.', qualification: 'Private certificate',
   years_experience: 4, linkedin_url: null, work_email: null, mobile: null,
   discussion_topics, skill_ids: ['language.sql'],
  },
 };
}

it('keeps old selections when an applicant edits only their contact details', () => {
 const saved = draft();
 const form = initialValues(saved, '', undefined);
 expect(form.discussion_topics).toBe('SQL');
 const revised = detailsOf({ ...form, work_email: 'member@example.test' }, saved);
 expect(revised).toMatchObject({ ...saved.details, discussion_topics: null, skill_ids: ['language.sql'], work_email: 'member@example.test' });
});

it.each([undefined, 'Preparing for SQL interviews'])('drops stale matches when replacing or clearing %s', topics => {
 const saved = draft(topics);
 const form = initialValues(saved, '', undefined);
 const revised = detailsOf({ ...form, discussion_topics: '  Building a portfolio.\nFinding a mentor.  ' }, saved);
 expect(revised).toMatchObject({ discussion_topics: 'Building a portfolio.\nFinding a mentor.', skill_ids: [] });
 const cleared = detailsOf({ ...form, discussion_topics: '   ' }, saved);
 expect(cleared).toMatchObject({ discussion_topics: null, skill_ids: [] });
});
