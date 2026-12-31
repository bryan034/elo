# elo architecture

The browser reaches Next.js and nine FastAPI services through NGINX. The production Compose overlay puts Caddy in front of NGINX. Eight services own MongoDB databases. Dashboard aggregates data over HTTP. Review is a scaffold outside the stack.

## Architecture diagrams

| File | Purpose |
|---|---|
| [Deployment and data ownership](diagrams/dockerised-mvp.puml) | Current Compose services, networks, gateway routes, databases, volumes and external providers. |
| [Service API dependencies](diagrams/service-api-dependencies.mmd) | Caller → callee HTTP requests. Dotted arrows are best-effort change notices. Assessment acknowledges them without starting an Evaluation. |
| [MongoDB collections](diagrams/mongodb_collections_uml.mmd) | Selected domain and operational collections, ownership, references and version metadata. |
| [Embedded objects](diagrams/mongodb_embedded_objects_uml.mmd) | Evidence, research, assessment and planning structures, including nested Roadmap planner state. |

Open `.mmd` files in a Mermaid preview and `.puml` files in a PlantUML preview. These diagrams describe source structure; detailed schemas and implementation limits remain in the service specifications and [API contracts](../../contracts/api/). Collection UML uses `users` as the logical Profile authority, physically stored in `accounts`. Assessment and Roadmap each have a `workspaces` collection. Assessment also keeps closing-plan operations in `roadmap_assessment_workspaces`. Cross-service references are resolved through APIs.

The [original PostgreSQL diagram](diagrams/reference/dockerised-mvp.puml) is retained unchanged for historical reference. It does not describe the current deployment.

## Deployment overview

```mermaid
flowchart TB
    Browser[Browser]
    Browser -->|Local HTTP · 127.0.0.1:8080 by default| Gateway
    Browser -->|Production HTTPS| Edge
    Stripe[Stripe] -->|Signed billing webhook| Edge
    subgraph Compose["Docker Compose · elo-profile or elo-production"]
        Edge["Caddy · production only"] -->|ingress| Gateway[NGINX]
        Gateway -->|web · pages and assets| Frontend["Next.js 16 · React 19"]
        Gateway -->|backend · /api/v1| Owners
        Gateway -->|backend · /api/v1/dashboard| Dashboard["Dashboard API · stateless"]
        Dashboard -->|HTTP · Profile, Roadmap, Assessment| Owners
        Owners["FastAPI data owners<br/>Profile · CV · Career · Assessment<br/>Roadmap · Jobs · Socials · Notification"]
        subgraph DB["Internal database network"]
            Init["One-shot initialisers"] --> Mongo[("MongoDB · eight databases<br/>8.2 local · 8.0 production")]
        end
        Owners -->|Each service accesses its own database| Mongo
        Mongo --> Data[(profile_data)]
    end
```

The [base stack](../../infrastructure/docker/compose.yaml) publishes NGINX on loopback. The [production overlay](../../infrastructure/docker/compose.production.yaml) removes that binding and publishes Caddy on ports 80 and 443. [Caddy](../../infrastructure/gateway/Caddyfile) terminates TLS and blocks development routes. [NGINX](../../infrastructure/gateway/nginx.conf) rejects `/internal/` and unknown `/api/` paths.

The [deployment diagram](diagrams/dockerised-mvp.puml) maps each route to its service, database and external providers. Profile bootstraps through MongoDB’s `init-profile.js` mount. Five one-shot jobs initialise Career and CV together, Assessment and Roadmap together, Jobs, Socials, and Notification.

## Request paths

- **Home** reads Career, CV, Assessment, Roadmap and Jobs through the gateway. The separate Dashboard API serves passive progress snapshots.
- **Pip** runs in Career. It reads Roadmap and Jobs with the owner’s bearer and forwards requested task or application changes to the owning API. For planning messages from the Roadmap page, Career calls the Roadmap adviser and checks progress. The browser resolves networking suggestions through Socials.
- **Planning** starts from a current Evaluation. Roadmap requests closing plans through Assessment’s private API. Assessment checks the Evaluation again before saving. Roadmap stores outlines and weekly blocks in its own workspace and sends completed-task skill points back to Assessment.
- **Calendar** sync runs in Roadmap. Public iCloud feeds supply busy times. Google Calendar can also sync sessions to a chosen writable calendar. Roadmap accepts new Google connections only in development. Existing links continue to sync in production.
- **Models** run through the OpenAI Python SDK with OpenRouter defaults and per-service overrides. Career uses OpenAI Responses for web research. CV, Career, Assessment and Roadmap can call OpenAI Decisions directly for input checks and routing.
- **Notifications** live in their own service. The browser lists and clears them through `/api/v1/notifications`. Socials and Roadmap create them through a private route guarded by a shared service token.
- **Events** runs in Socials in development. Discovery reads public feeds and ranks them with the owner's goal and skills. Hosting stores member events and registrations. Calendar reads the member's dates without creating study sessions.
- **Jobs** reads employer boards live. Real listings use the employer's application link and the user reports the outcome. In development a local test employer can issue a separate receipt for a synthetic application.

## Boundaries

- Next.js supplies pages, shared layouts, rendering, and interactive React components. It does not directly write domain records in MongoDB.
- Browser API calls use the gateway's `/api/v1` routes. The frontend joins the web network; backend services communicate over HTTP on the backend network.
- Each backend service owns its data and deploys independently. The dashboard aggregates through APIs and has no independent database.
- Compose runs one MongoDB container on the internal database network, with a separate database and credentials for each data-owning service.
- CV processing/conversation tasks and Career workflows execute inside their owning services with durable operation state, bounded work and recovery fencing. No separate worker microservice is introduced.
- CV originals are stored in the private `cv_originals` collection. Owners can download new originals until they delete the CV or their account. The ingestion worker honours the existing 24-hour expiry on legacy uploads and releases their byte reservations after removal. The latest extraction graph state, including parsed text, is persisted separately in `cv_extraction_states`; saved evidence and history remain in MongoDB.
- The home dashboard can mark Roadmap tasks complete and refresh its saved views. Scheduled progress reviews remain unimplemented.
- Planned replanning must preserve completed work and student edits without silently changing goals, deadlines or availability.
- Model calls and workers run inside the owning services. No separate AI microservice, message broker or vector database is deployed.

## Authentication status

Profile supports verified email and password accounts and optional Google sign-in. New accounts verify an emailed OTP before they receive a revocable 24-hour elo session. Local email can use Gmail SMTP or a test inbox. Production requires authenticated, encrypted SMTP. Canonical profile completion controls initial onboarding and workspace access. Browser credentials live in a Profile-issued HttpOnly cookie; a matching tab marker and browser header let NGINX forward the owner bearer to services for validation. Sign-out/account changes clear other tabs. Set the matching Google Web Client ID on both sides for Google mode. See the [application setup guide](../setup.md) for setup and remaining integration limits.

See [service boundaries](service-boundaries.md), [API planning](../api/README.md), and [MongoDB guidance](../../infrastructure/mongodb/README.md).

## Career input, goal and research

Preview parsing validates URLs/documents without model calls or persisted raw sources. Explicit extraction and conversational discovery save structured canonical goals through the same Career persistence path. One live workspace per account uses owner/version checks; Career's automatic saves can start cited public research without silently confirming that goal for CV clarification. Temporary checkpoints expire independently of persistent goals and research.

The `career_state.cv_confirmation` stamp stores the exact goal ID/version, selection version, projection hash, confirmable goal hash and acknowledgement time. Bounded confirmation receipts support exact retries. Context reads revalidate the stamp against the current canonical goal and selection, including a goal edit that advances its version before selection changes. Confirmation does not create another goal record or advance selection merely to record acknowledgement. Earlier UUID reviewed targets remain historical records; canonical reads filter their shape instead of treating them as current ObjectId goals.

Career reads saved CVs through the CV API and preserves their original UUIDs, source attribution and uncertainty. Its internal projection also accepts earlier ObjectId CV references. The 512 KiB Career intake limit is independent of CV's larger record limit; oversized data is rejected clearly without truncation. A source-identity mapping version is not treated as equivalent to Career's dotted skill registry, so future analysis remains responsible for explicit mapping.

## Saved CV and manual declarations — C01–C09

CV owns each upload, review item, source-specific correction and clarification;
Profile owns declarations embedded in the existing account. CV composes their
independent versions through authenticated APIs. Selection is stored separately
from upload status. The newest ready CV activates on first extraction. The owner
can switch to another ready CV. Same-name evidence requires an attach/distinct
choice and never becomes extra proof merely through repetition. See
[service boundaries](service-boundaries.md#c-facing-ownership-and-compatibility),
[CV rules](../../services/cv-service/SPEC.md) and
[Profile declaration rules](../../services/profile-service/SPECIFICATION.md#manual-capabilities--c07).

Material clarification uses the owner’s current confirmed Career context through
its API. No confirmed current goal defers preparation; a dependency outage offers retry.
Preparation records exact target/selection/extraction versions and rechecks current
selection. Pending questions follow relevance; answers and skips remain source facts
across target switches. A confirmed goal or completed clarification does not imply
a generated gap analysis or job readiness.

The conversational screen uses a CV-owned operational history with independent
revisions and action receipts. It can resume without a CV for manual declarations,
handle side questions without evidence changes, and show explicit correction/addition
choices. Messages and source-bound interpretations remain distinct. The server
retains paginated history in bounded segments without automatic expiry; a new
continuation links back to its full segment. See
[conversation boundaries](service-boundaries.md#conversational-cv-review).

Evaluation is the saved versioned comparison of CV and Profile evidence against the goal and interview research. Career goal skills can contain weighted sub-skills; Assessment compares their linked profile evidence and rolls rated sub-skills up to the goal skill. Roadmap generation requires a current Evaluation and uses the roadmap Assessment’s closing plans, including prioritised sub-skill gaps, to brief each week. A separate operation plans detailed tasks one week at a time. See the [Roadmap generation flow](service-boundaries.md#timed-roadmap).
