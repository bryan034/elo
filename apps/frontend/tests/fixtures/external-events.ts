import type { DiscoverableEvent } from '../../src/lib/api/community-events';
import type { ExternalEvent, ExternalEvents } from '../../src/lib/api/external-events';

export const workshop: ExternalEvent = {
  id: 'python-workshop',
  title: 'Python for data analysts',
  description: 'Explore public transport data with a mentor.',
  starts_at: '2037-04-02T16:30:00Z',
  ends_at: '2037-04-02T18:30:00Z',
  date_only: false,
  date_label: null,
  organiser_name: 'Example Labs',
  location_label: 'Online',
  format: 'online',
  category: 'Workshop',
  industries: ['Technology'],
  price: 'free',
  official_url: 'https://events.example.test/python',
  registration_url: 'https://register.example.test/python',
  registration_closes: null,
  requires_approval: true,
  sources: [{ name: 'CommunityGoWhere', url: 'https://communitygowhere.com/events' }],
  saved: false,
  match_reasons: ['Your Skills Profile includes Python'],
};

export const conference: ExternalEvent = {
  ...workshop,
  id: 'finance-conference',
  title: 'Finance careers conference',
  description: 'Meet employers and hear from industry speakers.',
  starts_at: '2037-04-01T00:00:00+08:00',
  ends_at: '2037-04-03T00:00:00+08:00',
  date_only: true,
  organiser_name: 'Example Institute',
  location_label: 'Example Convention Centre',
  format: 'in_person',
  category: 'Conference',
  industries: ['Finance'],
  price: 'paid',
  official_url: 'https://events.example.test/finance',
  registration_url: 'https://register.example.test/finance',
  requires_approval: false,
  match_reasons: [],
};

export const nativeEvent: DiscoverableEvent = {
  id: '4e09a65f-a6be-4e20-924d-35fa575536fd',
  title: 'Practice interviews together',
  description: 'Take turns answering interview questions.',
  category: 'Mock interview',
  industries: ['Design'],
  skills: ['Figma'],
  starts_at: '2037-04-02T11:00:00Z',
  ends_at: '2037-04-02T12:00:00Z',
  organiser_name: 'Synthetic Member',
  location_label: 'Online',
  format: 'online',
  capacity: 8,
  remaining_seats: 3,
};

export const listings = (saved = false): ExternalEvents => ({
  items: [{ ...workshop, saved }, conference],
  feeds: [
    { name: 'CommunityGoWhere', status: 'ready', refreshed_at: '2037-03-21T15:00:00Z' },
    { name: 'Engineers.SG', status: 'ready', refreshed_at: '2037-03-21T15:00:00Z' },
  ],
  matching_limited: false,
});
