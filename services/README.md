# Backend services

Profile, CV, Career, Assessment, Roadmap, Jobs, Socials, Notification and Dashboard have runnable FastAPI applications. Jobs fetches Singapore listings live and owns private application tracking. Assessment owns private versioned comparisons; Roadmap owns study settings, the saved adviser conversation, validated roadmaps, timed sessions, progress history and earlier untimed plans. [Dashboard](dashboard-service/README.md) aggregates progress without a database. [Notification](notification-service/README.md) owns the in-app inbox. Review remains a scaffold.

[Socials](socials-service/README.md) owns member profiles, expert availability, online coffee-chat bookings, member follow-up, and reports for the pilot. Development builds also support event discovery and hosting.

The service READMEs group endpoints by capability or Jira story and describe remaining limits. See the [API overview](../docs/api/README.md) and [service boundaries](../docs/architecture/service-boundaries.md).
