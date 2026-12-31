const development = process.env.NEXT_PUBLIC_ELO_APP_ENV === 'development'
  && process.env.NEXT_PUBLIC_ELO_PRODUCTION !== '1';

export const featureFlags = {
  eventDiscovery: development && process.env.NEXT_PUBLIC_ELO_EVENT_DISCOVERY === 'true',
  eventHosting: development && process.env.NEXT_PUBLIC_ELO_EVENT_HOSTING === 'true',
  jobs: development && process.env.NEXT_PUBLIC_ELO_JOB_APPLICATIONS === 'true',
  settings: true,
} as const;
