# API contracts

[socials-external-events.yaml](socials-external-events.yaml) adds gated discovery operations to [socials.yaml](socials.yaml) in development. The service compares the combined contract with the enabled application's generated OpenAPI.

[jobs.development.yaml](jobs.development.yaml) is the complete Jobs contract with the local application pilot enabled. [jobs.yaml](jobs.yaml) remains the default contract, including in production.

Profile's [product feedback input](models/product-feedback.schema.json) and
[receipt](models/feedback-receipt.schema.json) describe the synthetic Settings
submission. `auth-config.product_feedback_enabled` defaults to false. The
[private review app](../../services/profile-service/FEEDBACK.md) has no public API routes.

`profile.yaml`, `cv.yaml` and `career.yaml` describe the implemented FastAPI boundaries. CV includes saved upload/review, source selection, clarification, capability input and resumable conversations. Career includes canonical goal/chat, research/discovery and explicit version-bound confirmation for CV context. `assessment.yaml` and `roadmap.yaml` describe the separate comparison and conversational planning services. `jobs.yaml` describes job search and application tracking. `socials.yaml` describes access, online expert chats, follow-up, and moderation for the pilot. `notification.yaml` describes the public in-app notification routes; the private service create route is documented in the [Notification spec](../../services/notification-service/SPEC.md). [Dashboard](dashboard.yaml) exposes authenticated progress snapshots. [Review](review.yaml) remains a scaffold.

[models/](models/) contains JSON Schemas. `cv.schema.json` is the authoritative public saved-CV response. `career-cv-snapshot.schema.json` is Career's internal projection of that response and legacy CV reads; it is not a second CV store or a separate public CV API. Career owns the goal and research schemas. Assessment owns the comparison result.

`skill_groups` on CV detail, skills-profile, capability and Career workspace responses maps each skill name to a display category from `elo_shared.skill_groups`. It is derived on read, is not stored or hashed, and is not a skill identity.

Individual endpoint explanations live in service READMEs; the [API overview](../../docs/api/README.md) maps prefixes to services. Keep generated schemas aligned with implementation. Private internal routes stay behind the gateway.

[`socials-community.yaml`](socials-community.yaml) adds the community event paths and schemas to `socials.yaml` only when the development hosting flag is enabled. The contract tests compare the merged document with FastAPI's development OpenAPI output and the base document with the default application.

`assessment.schema.json` describes the new Assessment-owned result; `roadmap-plan.schema.json` describes a saved timed roadmap, including everything a generated plan returns except `assessment`, which is an open snapshot of Assessment's result, as are `inputs.goal`, `inputs.cv` and `context` in `roadmap.yaml`; `roadmap.schema.json` describes an earlier untimed plan. Producer schemas add canonical skill identities and Career source-grounded job dates without rewriting legacy references.

`role-research-v2.schema.json` and `interview-research-v2.schema.json` describe Career's version 2 research briefs for the About the role and Interview preparation tabs (camelCase, citations are source indexes 1..N); the older `role-summary` and `interview-prep` schemas describe the version 1 responses kept for compatibility.
