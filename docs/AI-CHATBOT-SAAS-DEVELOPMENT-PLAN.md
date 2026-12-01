# AI Chatbot SaaS Development Plan

Status: proposed implementation baseline. Date: 22 November 2026.

Development decisions: fresh development databases may be recreated; no preservation of current development records is required. Deployment and container provisioning are deferred. M0 covers runnable local contracts, validation, test adapters and baseline checks; real queue/storage/vector integration remains a prerequisite for the milestones that use it. See [M0 development scope](M0-DEVELOPMENT.md).

Build a SaaS product in which a customer creates a workspace, configures an AI chatbot, adds website pages, PDFs or text as knowledge, tests answers, and publishes a hosted chat link or website widget. Extend `ai-saas-api` and `ai-saas-dashboard`; retain their authentication, session security, administrative features and existing data.

The first release uses a modular NestJS application, independently runnable ingestion workers, PostgreSQL with pgvector, a durable job queue, private object storage and a small embeddable widget. Keep the customer experience simple while enforcing workspace isolation and usage limits on the server.

## Product scope and release boundaries

### First usable milestone

A verified customer can create a personal workspace, create a bot, add text or a text-based PDF, and ask questions in a playground that returns source references. Two customers cannot read or modify each other's resources. This milestone stays private until public-chat controls are complete.

### Public launch

The launch adds bounded website crawling, scanned-PDF handling or explicit rejection of unsupported scans, source update and deletion, a hosted chat page, a website bubble, conversation history, model selection, reliable usage enforcement, monitoring, backups and operational runbooks.

### Later capabilities

Paid self-service subscriptions, customer-owned model credentials, shared knowledge libraries, team invitations, lead capture, human handoff, scheduled recrawling and tools that perform external actions are separate increments. The initial public pilot can use manually assigned quotas. A paid launch additionally requires the billing phase below.

Launch chatbots answer from their published knowledge. Knowledge uploaded to a public bot must be suitable for public visitors. Internal knowledge needs a separate authenticated chat mode before it can be published. Explain this before import and publication.

## Existing foundation and required changes

| Existing capability                                             | Reuse                             | Required extension                                                         |
| --------------------------------------------------------------- | --------------------------------- | -------------------------------------------------------------------------- |
| NestJS identity, JWT sessions, verification, recovery and email | Customer account security         | Customer signup UI and atomic workspace onboarding                         |
| Platform roles and permissions                                  | Existing system administration    | Workspace membership policy, kept distinct from platform privileges        |
| Company and user records                                        | Existing CRM workflows            | Optional future company-to-workspace relationship; no automatic conversion |
| PostgreSQL, TypeORM and migrations                              | Business records and transactions | Tenant policies, vector extension and chatbot schema                       |
| Next.js shell, forms, tables, notifications and theme           | Product dashboard                 | Workspace switcher and bot-focused navigation                              |
| Shared loader and API client                                    | Foreground action feedback        | Dedicated streaming chat client and row-level ingestion progress           |
| Logging, health, error handling and mail outbox patterns        | Infrastructure conventions        | AI tracing, ingestion recovery and distributed quotas                      |

Existing CRM `companyId` filters do not establish SaaS tenant isolation. Existing roles are platform records; a customer's editor role must not grant platform-wide user or company access. Preserve the current administrative routes while adding explicitly workspace-scoped product routes.

## Architecture and code ownership

```mermaid
flowchart LR
    Dashboard[Next.js customer dashboard] --> Management[NestJS workspace APIs]
    Management --> Postgres[PostgreSQL and pgvector]
    Management --> Jobs[Durable job records]
    Jobs --> Dispatcher[Queue dispatcher]
    Dispatcher --> Queue[BullMQ and Redis]
    Queue --> Worker[Ingestion workers]
    Worker --> Storage[Private object storage]
    Worker --> Postgres
    Visitor[Hosted chat or website widget] --> Chat[NestJS public chat runtime]
    Chat --> Retrieval[Authorized retrieval]
    Retrieval --> Postgres
    Chat --> Providers[AI provider adapters]
    Chat --> Metering[Quota reservations and usage ledger]
```

The API and workers share source modules but run as separate processes. CPU-heavy parsing and OCR must not block the API event loop. The database records durable work; Redis transports work and supports shared rate limits. A queue outage must not lose a source accepted by the API.

Suggested backend structure:

```text
src/
  core/
    storage/              Private object access and signed uploads
    queue/                Queue connections and dispatch infrastructure
    observability/        Redacted logs, traces and metrics
  features/
    workspaces/           Ownership, membership and tenant context
    chatbots/             Configuration, lifecycle and publication
    knowledge/            Sources, revisions and authorized retrieval
    ingestion/            Durable jobs, extraction and indexing use cases
    ai-providers/         Model registry and provider adapters
    chat/                 Conversations, messages and streaming orchestration
    publishing/           Widget configuration and visitor tokens
    usage/                Reservations, limits and settlement
    billing/              Added for paid subscriptions
  main-ingestion-worker.ts
  main-job-dispatcher.ts
```

Keep controllers thin. Controllers validate DTOs and call application services. Services depend on narrow repository, storage, crawler, parser, embedding and model interfaces injected through explicit tokens. Infrastructure adapters implement those interfaces. Shared infrastructure must not import chatbot business logic. Use transaction-bound repository managers for related writes.

Suggested frontend structure:

```text
app/
  (dashboard)/w/[workspaceId]/
    page.tsx
    bots/[botId]/
      page.tsx
      knowledge/page.tsx
      playground/page.tsx
      conversations/page.tsx
      settings/page.tsx
      publish/page.tsx
    settings/page.tsx
    usage/page.tsx
  (public-chat)/chat/[botId]/page.tsx
  (public-chat)/embed/[botId]/page.tsx
components/
  chat/                   Shared playground, hosted chat and widget components
  chatbots/               Builder and publication UI
  knowledge/              Import forms, source list and progress
  workspaces/             Workspace selection and membership UI
lib/api/chat-stream.ts    Streaming transport separate from the JSON client
widget/                   Small versioned loader build and embed contract
```

Public chat layouts must not depend on dashboard authentication. Keep the widget loader in the frontend repository initially; a third repository is not required. Use an isolated iframe for the chat UI and a small script for the launcher and sizing.

## Database design

### Size and normalization decisions

Start with eight product tables and two operational tables: ten new tables in total. The operational tables are justified by durable processing and race-safe quota enforcement. Add tables for invitations, provider credentials and billing only when those capabilities ship.

One bot owns its sources in the first release. Do not create `knowledge_bases` and a bot-to-knowledge join table until sources genuinely need to be shared. Do not create duplicate customer/user records, a visitor profile table, separate tables per model provider, or an application record for every queue event.

Use UUID identifiers, `timestamptz` for timestamps and integer or fixed-precision values for accounting. Never use floating-point money. Append-only or generated records do not need `updated_at`. Do not extend the existing timestamped `BaseEntity` when its columns are unnecessary.

### Launch tables

| Table               | Necessary columns                                                                                                                                                | Purpose and constraints                                                                                                                                                                                                                                             |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `workspaces`        | `id`, `name`, `owner_id`, `state`, `limits`, `created_at`, `updated_at`                                                                                          | `owner_id` references existing users. `state` is active/deleting. Validated `limits` JSONB contains the workspace's actual entitlements, without a duplicated plan display name.                                                                                    |
| `workspace_members` | `workspace_id`, `user_id`, `role`                                                                                                                                | Composite primary key. Non-owner roles initially editor/viewer. Owner authority comes only from `workspaces.owner_id`; do not store a duplicate owner membership.                                                                                                   |
| `chatbots`          | `id`, `workspace_id`, `name`, `model_key`, `settings`, `status`, `created_at`, `updated_at`                                                                      | Status draft/live/paused/deleting. Model key resolves through the server model registry. UUID also identifies public bots; it is not an authentication secret.                                                                                                      |
| `knowledge_sources` | `id`, `chatbot_id`, `kind`, `name`, `config`, `revision`, `active_revision`, `state`, `created_at`, `updated_at`                                                 | Kind website/pdf/text. Typed config contains a website root/scope or an immutable upload key. Active revision is nullable until indexed. State active/deleting supports safe asynchronous cleanup.                                                                  |
| `knowledge_chunks`  | `id`, `source_id`, `revision`, `position`, `content`, `embedding`, `metadata`                                                                                    | Unique source/revision/position. Metadata holds source URL, page and heading as applicable. Only active, authorized revisions are searchable.                                                                                                                       |
| `conversations`     | `id`, `chatbot_id`, `channel`, `created_at`, `last_message_at`                                                                                                   | Channel playground/public distinguishes internal testing from visitor traffic. Conversation content remains workspace-owned.                                                                                                                                        |
| `messages`          | `id`, `conversation_id`, `request_id`, `role`, `content`, `citations`, `created_at`                                                                              | Unique conversation/request/role for the initial one-user-one-answer turn contract. Role user/assistant. Citations contain small reference snapshots, not copies of entire documents.                                                                               |
| `usage_events`      | `id`, `workspace_id`, `chatbot_id`, `operation`, `status`, `reserved_units`, `actual_units`, `metrics`, `created_at`, `settled_at`                               | Stable operation UUID provides idempotency. Bot may be null after approved deletion. Status reserved/settled/released/uncertain. Metrics hold validated token/page counts and the applicable price/profile reference.                                               |
| `ingestion_jobs`    | `id`, `source_id`, `revision`, `operation`, `input`, `output_key`, `status`, `attempts`, `available_at`, `lease_until`, `last_error`, `created_at`, `updated_at` | Operational table. Operation ingest/purge. Unique source/revision/operation. Input freezes the artifact keys, crawl scope and processing profile. Output key points to an immutable result manifest. Attempts also supplies a monotonically increasing claim fence. |
| `workspace_usage`   | `workspace_id`, `period_start`, `used_units`, `reserved_units`                                                                                                   | Operational aggregate with composite primary key. Used and reserved counters are transactionally maintained from the ledger and regularly reconciled.                                                                                                               |

`settings`, `config`, `limits`, `metrics` and job `input` are small, separately validated structures with documented schemas. Never put arbitrary request bodies into them. Ownership, statuses, relationships and fields used to enforce limits remain explicit columns. Large PDFs, extracted page snapshots and source manifests live in private object storage.

Job input snapshots intentionally preserve historical processing inputs. Workspace usage counters intentionally duplicate ledger aggregates to enforce budgets efficiently. These are bounded operational repetitions, not duplicate sources of business truth.

Source API status is derived from the latest requested ingestion job and its active revision. A source can therefore report an update failure while its previous revision remains ready for chat. Do not add an independently mutable processing status to the source that can drift from job state.

Owner creation, transfer and membership updates lock the workspace row. The owner is implicitly a member. Reject a non-owner membership entry for the owner. During transfer, remove the new owner's old membership and optionally add the previous owner as an editor in the same transaction. Prevent account deletion from orphaning owned workspaces.

### Relationships and tenant enforcement

```text
existing users -> owned workspaces
existing users <-> workspace_members <-> workspaces
workspaces -> chatbots -> knowledge_sources -> knowledge_chunks
knowledge_sources -> ingestion_jobs
chatbots -> conversations -> messages
workspaces -> usage_events and workspace_usage
```

Resolve child ownership through indexed parent relationships rather than repeating `workspace_id` everywhere. Usage records carry it directly because quota checks and financial aggregation are workspace-local. If measured retrieval scale later requires denormalized tenant keys, add them with composite foreign keys and backfill checks that make mismatches impossible.

Every service operation requires an authenticated workspace policy context, except the deliberately limited visitor runtime. Derive membership on the server; never trust a request's workspace ID alone. Separate platform administration from workspace roles. Any support override must be explicit, narrowly scoped and audited.

| Capability                                                            | Owner | Editor | Viewer |
| --------------------------------------------------------------------- | ----- | ------ | ------ |
| Read bots, knowledge, transcripts and usage                           | Yes   | Yes    | Yes    |
| Create/edit bots and knowledge; use playground                        | Yes   | Yes    | No     |
| Publish/pause a bot                                                   | Yes   | Yes    | No     |
| Delete a bot                                                          | Yes   | No     | No     |
| Manage members, ownership and workspace deletion                      | Yes   | No     | No     |
| Manage paid subscriptions or customer provider credentials when added | Yes   | No     | No     |

All three roles operate only within their workspace. Viewing the workspace's transcripts is an explicit role capability; offer a narrower role later if customers need knowledge-only access.

Add PostgreSQL row security as defense in depth, including child-table policies through indexed parents. Tenant context must be set transaction-locally on the same connection used by repositories. Never leave session-level tenant state on pooled connections. Use a non-owner, non-BYPASSRLS runtime role. Worker access uses a verified job/source scope; it must not turn into an unrestricted API bypass. Test policies for recursion, joins and connection reuse.

### Index and constraint budget

| Access pattern               | Initial index or constraint                                                                                |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------- |
| Owner workspace list         | `workspaces(owner_id)`                                                                                     |
| Member workspace list        | `workspace_members(user_id, workspace_id)` in addition to its primary key                                  |
| Workspace bot list           | `chatbots(workspace_id, created_at DESC, id)`                                                              |
| Bot source list              | `knowledge_sources(chatbot_id, created_at DESC, id)`                                                       |
| Source chunks                | Unique `(source_id, revision, position)`                                                                   |
| Source job lookup            | Unique `(source_id, revision, operation)`                                                                  |
| Dispatcher and recovery      | Partial index on `(available_at, id)` for queued/retry jobs; lease lookup for running jobs                 |
| Conversation inbox           | `conversations(chatbot_id, last_message_at DESC, id)`                                                      |
| Message timeline             | `(conversation_id, created_at, id)` and unique `(conversation_id, request_id, role)`                       |
| Usage reporting              | `usage_events(workspace_id, created_at DESC, id)`                                                          |
| Outstanding reservations     | Partial index for reserved/uncertain usage events                                                          |
| Vector and keyword retrieval | Start with measured exact retrieval and full-text search; add ANN indexes after filtered recall benchmarks |

Index foreign keys used by joins or deletion. Add checks for allowed states, positive revisions, nonnegative counters and bounded settings. Use restrictive ownership foreign keys and explicit cleanup workflows. Avoid speculative indexes and full-table recounts on every chat turn. Use cursor pagination for messages and conversation history; retain the existing bounded pagination contract where appropriate for small management lists.

### Revisions and deletion

Editing a source increments its revision and creates its ingestion job in one transaction. Workers stage new chunks and a source manifest. Activation locks the source, verifies the claimed job fence and requested revision, and changes `active_revision` atomically. A completed older job cannot activate after a newer edit or after deletion. Retrieval continues using the previous active revision while an update is processing.

A website source can contain many pages; the immutable manifest records page URLs, artifact keys, hashes and page-level failures. This avoids adding a separate page table in the first release. A rerun reuses unchanged artifacts/embeddings where safe and records removed pages. Partial crawls require an explicit publish decision; do not silently treat failed pages as deleted pages.

Deletion first marks the resource unavailable and commits durable purge work. Retrieval must exclude a deleting source immediately. Purge removes chunks and source artifacts idempotently, then hard-deletes source/job records. Bot and workspace deletion follow the same parent state machine and finish only after child cleanup. Do not delete the only purge intent before external storage cleanup succeeds. Define retention separately for conversations, operational events, billing evidence and backups; disclose backup expiry rather than promising immediate backup erasure.

## Model and retrieval decisions

Start with one platform-managed chat provider and an allowlisted model registry, then prove a second adapter before general multi-provider availability. No provider credentials enter the browser. Keep provider code behind an `AiProvider` port so the application is independent of the SDK chosen to implement it.

Each registry entry declares streaming support, context/output limits, supported parameters and usage accounting. Show only supported controls. Revalidate saved settings when switching a model. Provider failures must not trigger an unapproved fallback to a different provider or data region.

Use one fixed embedding profile at launch. Record the embedding model, dimensions, chunker/parser version and processing configuration in immutable job input. Changing a chatbot's chat model does not re-embed its knowledge. Changing the embedding profile requires an explicit tested migration and complete reindex rollout; do not mix incompatible vector spaces or dimensions during ordinary source updates.

Retrieval combines authorized full-text and semantic candidates, fuses rankings, and optionally reranks after a measured quality benefit. Apply source/workspace/channel restrictions inside retrieval queries, before passages are exposed to application code or the model. Initial chunk sizes, overlap and candidate counts are experiment settings selected using representative PDFs, websites and English/Urdu queries; they are not universal constants.

Preserve headings, tables and source references. Scanned PDFs must enter OCR or return a clear unsupported-document error. Empty extraction must never appear as successful ingestion. Prompt assembly treats retrieved passages as untrusted evidence, uses a bounded conversation history, and asks for source-grounded responses. The model does not decide authorization. If adequate evidence is unavailable, return the configured fallback and avoid fabricated citations.

## Customer UI and interaction rules

The customer starts at Bots. Platform user, role and company administration stays in a separate permission-gated area. Workspace settings and usage are secondary navigation entries. A workspace switcher appears only when it is useful.

| Screen        | Main action          | Required experience                                                                 |
| ------------- | -------------------- | ----------------------------------------------------------------------------------- |
| Onboarding    | Create workspace     | One name field, sensible default, clear verification state                          |
| Bots          | Create chatbot       | Cards or a simple list showing name, availability and next action                   |
| Bot overview  | Continue setup       | Three steps: add knowledge, test answers, publish                                   |
| Knowledge     | Add knowledge        | Website/PDF/Text choices, visible progress, meaningful errors and retry             |
| Playground    | Ask a question       | Actual model/retrieval path, citations and easy new conversation                    |
| Conversations | Open conversation    | Searchable paginated list and readable transcript; no promise of live human handoff |
| Settings      | Save changes         | Basic instructions first; model limits and technical controls in Advanced           |
| Publish       | Publish and copy     | Public-data reminder, live preview, copy link/script, domain settings and pause     |
| Usage         | Understand allowance | Used and remaining credits, reporting period and explanation of exhausted limits    |

Source processing has row-level queued/processing/ready/failed indicators. The existing global loader handles short foreground work; it must not block the dashboard throughout a crawl or stream. Chat uses a local connecting/typing indicator and Stop action. Keep forms usable after errors, prevent duplicate writes and warn before leaving unsaved edits. Show successful copy/save feedback through existing notifications.

Support keyboard navigation, visible focus, labelled controls, readable errors, light/dark themes, mobile layouts and Urdu RTL. Streaming announcements should be batched rather than announcing every token. Tables scroll within their container on small screens. Avoid displaying internal job IDs, vector parameters or stack traces to ordinary customers.

At launch, live configuration changes apply to new turns after an explicit Save, with a clear notice on live bots. Pause overrides live availability immediately. Draft/published configuration forks and full release history are deferred; do not imply a draft setting is isolated from the live bot if that feature has not been built.

## API contracts

Use `/api/v1` in NestJS. Management endpoints require the existing user session plus a verified workspace context. Successful JSON responses follow the existing API envelope; streaming endpoints have a separate documented event contract.

| Module            | Principal routes                                                                                                              |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Workspaces        | `POST /workspaces`, `GET /workspaces`, `GET/PATCH /workspaces/:workspaceId`, member list/add/change/remove and owner transfer |
| Bots              | `GET/POST /workspaces/:workspaceId/bots`, `GET/PATCH/DELETE /workspaces/:workspaceId/bots/:botId`                             |
| Models            | `GET /workspaces/:workspaceId/models` returns supported public capabilities, never secrets                                    |
| Uploads           | `POST /workspaces/:workspaceId/uploads` creates a constrained upload intent; the source API verifies the completed artifact   |
| Knowledge         | Source list/create/read/update/delete beneath a scoped bot; `POST .../sources/:sourceId/reindex` and source/job status        |
| Website discovery | `POST .../bots/:botId/website-discovery` accepts bounded discovery work; status/result endpoint supplies selectable pages     |
| Playground        | `POST .../bots/:botId/playground/conversations` and a scoped streaming message endpoint                                       |
| Conversations     | Scoped conversation list, transcript and deletion endpoints                                                                   |
| Publishing        | `POST .../bots/:botId/publish`, `POST .../bots/:botId/pause` and embed configuration                                          |
| Public chat       | `GET /public/bots/:botId/config`, `POST /public/bots/:botId/conversations`, `POST /public/conversations/:id/messages`         |
| Usage             | `GET /workspaces/:workspaceId/usage`; owner-only limit management remains platform controlled for the pilot                   |

Website discovery is bounded work before a website source is saved. Implement it using the same durable worker infrastructure with an explicitly short-lived discovery source/job, then either promote it into a normal source or purge it on expiry. Do not create a second unbounded crawl system or leave abandoned discovery artifacts indefinitely.

Accept a client-generated request UUID for each message turn. Scope idempotency to the authenticated conversation; repeated submissions must not duplicate provider work, messages or charges. Derive the ledger operation UUID from the workspace, conversation and request identifiers using a server-controlled UUID namespace, so the same client UUID used in a different conversation cannot collide with another tenant's operation. Resolve an existing completed turn, return its in-progress state, or report an uncertain outcome rather than automatically repeating a possibly billed call. Lock/serialize active generation per conversation so two tabs do not corrupt history.

Persist the user message with successful request admission. For the first release, persist an assistant message only after a completed answer; cancelled partial output is visibly marked incomplete in the current UI and is not presented as a completed transcript entry. The corresponding usage operation retains its cancellation or uncertain accounting outcome. A future resumable-generation feature may add message delivery state when that state needs durable representation.

The streaming response uses SSE-framed events over a fetch-based POST stream: `started`, `delta`, `sources`, `usage`, `done`, `error`. Define event payloads and completion rules before implementation. Forward cancellation, disable proxy buffering and set appropriate timeouts. Do not route streams through helpers that call `response.json()`. Once output has started, do not silently retry and append a second answer.

Public configuration exposes only safe published fields. Creating a visitor conversation issues a short-lived signed token bound to its bot and conversation. A public bot identifier never authorizes access to another conversation. An expired token starts a new conversation unless the caller presents a valid recovery credential; never issue access to an existing conversation just because its ID is supplied. Do not depend on third-party dashboard cookies in the widget.

## Development milestones

Each milestone contains backend, UI, tests and documentation. Complete its exit gate before starting dependent functionality. Use small reviewable changes.

### M0 Baseline and contracts

Dependencies: none.

- Record baseline builds, lint, formatting and existing tests in both repositories; distinguish pre-existing failures.
- Confirm migration ordering, current session/role contracts and frontend route conventions.
- Specify model/crawler/storage ports, request envelopes, error codes, streaming events and configuration schemas.
- Select the initial chat provider, embedding profile and representative evaluation corpus. Use stub adapters in CI.
- Inspect current local PostgreSQL and document missing prerequisites. Fresh development data is permitted. Prepare actual queue/storage/vector services when M3/M4 needs them; deployment and container provisioning are deferred by the current scope decision.
- Pin supported dependency versions during implementation and document provider/data-region requirements.

Exit gate: local development and no-network contract tests run, contracts are reviewable, baseline failures are resolved or documented, and remaining infrastructure prerequisites are explicit.

### M1 Workspace ownership and customer onboarding

Dependencies: M0.

- Add workspace/membership migrations, transaction-scoped tenant context and ownership policy.
- Build signup, verification, create-workspace and workspace-switching UI using existing auth APIs.
- Atomically create the workspace and its owner relationship. Keep existing CRM records untouched.
- Implement owner/editor/viewer capabilities and separate platform administration.
- Add RLS and real-database tests, including pooled-connection reuse and forged workspace IDs.

Exit gate: two accounts own isolated workspaces; membership removal takes effect on the next request; no role can promote itself into platform authority.

### M2 Chatbot builder and settings

Dependencies: M1.

- Add bot schema, CRUD, model registry endpoint and settings validation.
- Build bot list, minimal create form, overview checklist and shared tab layout.
- Add name, instructions, greeting, fallback, language behavior, appearance and supported advanced model controls.
- Implement draft/live/paused/deleting lifecycle; publishing stays gated until M10.

Exit gate: owners/editors manage their own bots, viewers cannot write, invalid settings fail clearly, and model switching rejects unsupported values.

### M3 Durable processing and private uploads

Dependencies: M1 and M2.

- Add source/job schema, constrained private uploads and artifact validation.
- Add durable dispatch, queue adapters, worker claiming, fenced leases, retry backoff and terminal failure states.
- Reconcile accepted jobs that were never enqueued, stalled workers and lost Redis deliveries.
- Restrict PDF types, size/page limits and parser resource use. Clean abandoned uploads after a defined expiry.
- Add structured job logs without source contents or credentials.

Exit gate: API/dispatcher/worker restarts and a queue outage cannot lose accepted work; stale workers cannot activate results.

### M4 Text and PDF knowledge ingestion

Dependencies: M3.

- Build text/FAQ input, PDF upload, source list, detail, edit, retry and remove flows.
- Add chunk/vector migrations and indexes selected for the initial embedding profile.
- Extract text, normalize content, chunk and embed through adapters.
- Store immutable inputs/manifests and atomically activate successful revisions.
- Add OCR or explicitly reject image-only files at the private milestone; scanned-PDF support is a public-launch decision gate.
- Implement unavailable-first deletion and durable artifact purge.

Exit gate: a bot can index text/PDF content; empty extraction is an error; failed updates preserve previous knowledge; removal immediately prevents retrieval.

### M5 Authorized retrieval and quality evaluation

Dependencies: M4.

- Implement authorized keyword/vector retrieval with citations and bounded context.
- Establish a versioned evaluation set covering FAQs, exact codes, tables, multi-page PDFs, Urdu/English and unanswerable questions.
- Compare candidate chunking/retrieval configurations; tune against evidence rather than fixed assumptions.
- Add cross-workspace, cross-bot, old-revision and deleted-source negative tests.
- Inspect query plans and filtered recall before enabling approximate indexes. Evaluate tenant partitioning if shared ANN indexes reduce isolation/performance quality.

Exit gate: all isolation cases return zero unauthorized passages; answer/citation targets for the agreed corpus are met and recorded.

### M6 Usage accounting and request admission

Dependencies: M2 and M3; complete before real-provider playground use is exposed to customers.

- Add usage ledger and period aggregate migrations.
- Define integer credit units, price/profile versioning, period boundaries and pilot workspace limits.
- Atomically reserve the maximum allowed operation cost before a provider/crawler call; bound output and crawl work to that reservation.
- Reconcile actual usage on completion, release proven-unused reservations and preserve uncertain outcomes conservatively for reconciliation.
- Add distributed per-workspace/per-bot/per-visitor throttling and concurrency limits.
- Build a simple usage page and actionable limit errors.

Exit gate: concurrent requests cannot spend beyond the admitted allowance; retries cannot double charge; a period rollover cannot settle a reservation into the wrong period.

### M7 Conversation runtime and playground

Dependencies: M5 and M6.

- Add conversation/message schema, request idempotency and generation serialization.
- Integrate the first provider, bounded history, streaming, cancellation, citations and fallback responses.
- Build reusable chat components and the authenticated playground.
- Add transcript list/detail and explicit playground/public channel labeling.
- Prove a second provider adapter before displaying multi-provider availability; add capability contract tests.

Exit gate: a customer can complete the first usable milestone; failures/cancellation leave consistent messages and settled or explicitly uncertain usage.

### M8 Website discovery and ingestion

Dependencies: M4 and M6; reuse M5 evaluation and retrieval.

- Implement crawler adapter, sitemap discovery, page selection, path rules and crawl caps.
- Enforce network egress policy, safe redirects, DNS/IP validation and private-address denial for every fetched resource.
- Add same-origin scope defaults, robots handling, time/size limits and sanitized content extraction.
- Track per-page outcomes in manifests; deduplicate unchanged pages and preview removals/partial updates.
- Build URL-to-page-selection UI, retry errors and manual refresh. Scheduled refresh is a later increment.

Exit gate: a bounded website becomes usable knowledge; private-network targets fail; partial crawls do not silently wipe valid pages; costs stay within the reservation.

### M9 Publishing and embeddable chat

Dependencies: M7 and M8.

- Build hosted public chat and isolated iframe UI from shared chat components.
- Add a small versioned widget loader with a stable bot ID contract, accessibility and responsive sizing.
- Implement visitor tokens, conversation boundaries, bot availability checks and public endpoint limits.
- Add per-bot allowed domains, CSP frame restrictions and exact-origin `postMessage` validation.
- Build Publish tab with a public-knowledge confirmation, preview, copy link, copy script and pause.
- Keep provider credentials, internal instructions and raw retrieved passages out of public configuration.

Exit gate: a plain HTML site and a React site can embed the bot; pause is enforced promptly; visitors cannot read other conversations; unsupported origins and abuse limits behave as documented.

### M10 Operational hardening and public pilot

Dependencies: M1 through M9.

- Finish distributed throttling and review the existing foundation's remaining deployment-hardening work.
- Add worker liveness, queue age, index readiness, provider errors, latency and spend metrics with redacted tracing.
- Test backups/restores for relational data and original files, including reindex recovery.
- Test source/bot/workspace deletion, abandoned artifacts and reservation reconciliation after failures.
- Review prompt injection, unsafe markdown/HTML, credential exposure, upload parsing, cross-tenant access and public cost abuse.
- Run accessibility, mobile, RTL, light/dark and network-failure checks.
- Deploy to staging, then an invite-only pilot with bounded quotas. Increase availability after pilot defects and operational gaps are resolved.

Exit gate: launch acceptance checklist passes; rollback, incident response and deletion procedures have been exercised.

### M11 Paid subscriptions

Dependencies: M6 and M10. Required before charging self-service customers.

- Select a billing provider supported by the operating business and target customers.
- Add a subscription table only for provider customer/subscription references, status, plan key and current period fields actually needed.
- Add a deduplicated webhook inbox with event ID, processing state and bounded retained payload/reference; verify signatures and tolerate out-of-order events.
- Map subscription entitlements into workspace limits. Keep payment status separate from user authentication.
- Enforce allowances from the internal ledger; external metering is asynchronous and is not the admission-control authority.
- Test upgrades, downgrades, cancellation, payment failure, duplicate events and reconciliation.

Exit gate: test-mode payments produce correct entitlements and usage without duplicate billing; invoice/support flows are documented.

### M12 Optional product extensions

Dependencies: relevant stable modules above.

- Team invitations: add invitation records with hashed single-use tokens, recipient, role and expiry. Membership grants remain workspace-local.
- Customer API keys: add encrypted/secret-manager-backed provider connections, test/rotate/revoke operations and strict endpoint allowlists. Reuse the existing adapter ports.
- Shared knowledge: introduce knowledge libraries and explicit bot-library links; migrate ownership and retrieval policies before enabling sharing.
- Scheduled recrawling: add per-source scheduling only when sold or requested, using the existing job and quota system.
- Leads/handoff: add dedicated records when those workflows exist; avoid overloading messages or users.
- Tools/actions: add explicit server-side permission checks and action-specific authorization. Retrieved content must never authorize a side effect.

## Usage consistency and failure recovery

Quota admission locks or atomically updates the appropriate workspace-period row, inserts an idempotent reservation and confirms that used plus reserved units plus the new reservation fit the limit. Commit before external work. Settlement updates the same original period and ledger row in one transaction. Admission covers ingestion as well as chat.

Bound each operation so its worst permitted charge fits its reservation. A provider can charge for interrupted output. When actual usage cannot be determined after a crash, retain an uncertain record and reconcile it; do not assume a disconnected browser means a free request. Never automatically replay a provider call that may already have started generating unless that provider's idempotency contract makes it safe.

Job delivery is at least once. A job ID and fenced database claim protect against duplicate dispatch and stale workers. External extraction/embedding may still be attempted more than once after failures; idempotent database writes and bounded retries prevent duplicate published knowledge, while the usage system records billable attempts honestly. Keep live chat latency independent of ingestion worker capacity.

## Security and privacy controls

| Boundary         | Required control                                                                                       |
| ---------------- | ------------------------------------------------------------------------------------------------------ |
| Customer data    | Membership checks, tenant-aware queries, RLS, scoped caches and real-database isolation tests          |
| Public knowledge | Explicit publication confirmation; public runtime can retrieve only public bot sources                 |
| Visitor sessions | Short-lived bot/conversation-bound tokens, no dashboard credentials, no ID-based conversation takeover |
| Website crawling | Egress restrictions, IP/DNS/redirect checks, bounded crawl scope and private-network denial            |
| Files            | Private storage, signed bounded uploads, verified types/sizes, resource-limited parser/OCR execution   |
| Retrieved text   | Untrusted evidence boundary, bounded context, injection tests and no automatic tool authorization      |
| Rendered output  | Sanitized markdown, safe links and no execution of model-provided HTML/scripts                         |
| Credentials      | Backend-only secrets, encryption/key management, rotation and redacted errors/logs                     |
| Cost             | Admission reservations, rate/concurrency limits, idempotency and uncertainty reconciliation            |
| Deletion         | Immediate retrieval denial, durable purge, retention schedule and backup expiry policy                 |

Do not treat a domain allowlist, CORS policy or bot UUID as sufficient authentication for private data or paid unrestricted API access. A public widget is intentionally callable by anonymous users; abuse protection and quotas remain necessary even on allowed websites.

## Test and evaluation strategy

| Layer                  | Meaningful checks                                                                                                                  |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| Unit                   | Ownership rules, capability validation, chunking boundaries, stream event parsing and accounting state transitions                 |
| PostgreSQL integration | Migrations, RLS under runtime roles, FK/check constraints, lease fencing, atomic revision activation, quota races and idempotency  |
| Worker integration     | Crash between save/enqueue, duplicate delivery, lease expiry, stale completion, parser failure and delete during ingestion         |
| API integration        | Real authentication plus workspace policy, visitor token scope, request limits, safe uploads and stream cancellation               |
| Browser                | Signup/workspace, bot creation, imports, progress/retry, playground citations, publication, embed, transcript and exhausted quotas |
| Retrieval evaluation   | Answer relevance, citation correctness, unanswerable fallback, exact codes, multilingual questions and source updates              |
| Abuse and privacy      | Cross-tenant attempts, private-network URL variants, poisoned PDFs/pages, unsafe output and credential/log leaks                   |
| Reliability and load   | Concurrent chat, queue backlog, provider timeout, Redis outage, database reconnect, disconnect accounting and backup restore       |

Use fake provider/crawler/storage adapters for deterministic CI and an isolated test database/object prefix. Live-provider smoke tests are opt-in, budgeted and use non-sensitive fixtures. Never scrape arbitrary live sites during routine CI. Keep the evaluation corpus versioned with the retrieval/prompt configuration that produced its results.

Proposed initial quality gates, to validate against the agreed corpus: at least 50 answerable and 20 unanswerable questions; at least 90 percent of answerable cases judged supported and useful; at least 95 percent citation correctness; at least 95 percent appropriate fallback on unanswerable cases; zero unauthorized retrievals in the full isolation suite. Record sample size and human review criteria. These are launch targets, not measured current results or guarantees for every future document.

At M0, define the supported launch load profile, document/page limits and latency/error budgets for the selected provider and hosting. At M10, measure p50/p95 retrieval latency, time to first token, total response time, queue age, indexing throughput and per-answer cost against that profile. Do not claim a concurrency capacity from a generic benchmark or an unloaded local demo.

## Deployment and operation

- Run the frontend, API, dispatcher and ingestion workers independently. Scale chat and ingestion based on different bottlenecks.
- Use a pgvector-enabled PostgreSQL deployment compatible with existing data, managed Redis or durable Redis configuration, private object storage and managed secrets.
- Configure TLS, trusted proxies, exact management origins, public endpoint policy, body limits, streaming timeouts and no proxy buffering for chat.
- Use separate migration/runtime database credentials. Apply expand-and-contract migrations before code that depends on new schema. Do not drop existing auth/CRM tables.
- Keep liveness checks local and readiness checks bounded. Provider outages should produce controlled runtime errors rather than making every process restart.
- Monitor provider failure rates, queue recovery, stuck jobs, source freshness, vector availability, rejected quotas, uncertain charges and cleanup backlog.
- Prepare runbooks for provider outage, compromised credentials, cost spikes, ingestion backlog, tenant data incidents, restore and rollback.
- Back up relational records and source artifacts. A vector index can be regenerated, but rebuilding time and embedding cost must be included in recovery planning.
- Roll back releases by pausing publication/new work and deploying the last compatible application version. Prefer forward schema fixes over destructive rollback after customer data exists.

## Delivery checklist

- [x] M0 Baseline and contracts under the development-only scope; see [validation results](M0-VALIDATION.md)
- [ ] M1 Workspace ownership and customer onboarding
- [ ] M2 Chatbot builder and settings
- [ ] M3 Durable processing and private uploads
- [ ] M4 Text and PDF ingestion
- [ ] M5 Retrieval and quality evaluation
- [ ] M6 Usage accounting and request admission
- [ ] M7 Conversation runtime and playground
- [ ] M8 Website discovery and ingestion
- [ ] M9 Publishing and embeddable chat
- [ ] M10 Operational hardening and public pilot
- [ ] M11 Paid subscriptions when required
- [ ] M12 Individually selected extensions

Every completed milestone includes migration notes, API documentation, UI screenshots where relevant, focused automated checks, unresolved limitations and a reproducible local setup. Keep this plan as the canonical cross-repository reference rather than duplicating it in both projects.

## Public launch acceptance

- [ ] A new verified customer completes onboarding without platform-admin assistance.
- [ ] Two workspaces cannot retrieve or mutate each other's bots, files, chunks, messages, usage or credentials.
- [ ] Text, supported PDFs and bounded website pages produce cited answers; unsupported documents explain the failure.
- [ ] Source changes, removals and failed jobs preserve the documented active-version behavior.
- [ ] A model switch validates settings and does not unnecessarily re-embed knowledge.
- [ ] Playground/public conversations remain separated and visitor session boundaries hold.
- [ ] Hosted links and the script widget work on desktop/mobile with keyboard access.
- [ ] Pause and deletion stop public retrieval before external cleanup finishes.
- [ ] Concurrent requests cannot bypass quotas or cause duplicate application charges.
- [ ] Backups, restore, job recovery, uncertain usage and deletion have operational owners and tested procedures.
- [ ] Measured retrieval quality and load results meet the agreed launch targets.
- [ ] Paid subscriptions, if offered, pass M11 before collecting real payments.

## Reference documentation

- [Existing backend foundation roadmap](roadmap.md) and [working guide](WORKING-GUIDE.md)
- [Existing frontend loading conventions](../../ai-saas-dashboard/docs/LOADING.md)
- [PostgreSQL row security](https://www.postgresql.org/docs/current/ddl-rowsecurity.html)
- [pgvector retrieval, filtering and multitenancy](https://github.com/pgvector/pgvector)
- [NestJS queues](https://docs.nestjs.com/techniques/queues)
- [AI SDK provider management](https://ai-sdk.dev/docs/ai-sdk-core/provider-management)
- [Claude API compatibility differences](https://platform.claude.com/docs/en/cli-sdks-libraries/libraries/openai-sdk)
- [OpenAI File Search](https://developers.openai.com/api/docs/guides/tools-file-search)
- [Firecrawl crawling](https://docs.firecrawl.dev/features/crawl)
- [Docling document processing](https://github.com/docling-project/docling)
- [OWASP RAG security](https://cheatsheetseries.owasp.org/cheatsheets/RAG_Security_Cheat_Sheet.html)
- [OWASP SSRF prevention](https://cheatsheetseries.owasp.org/cheatsheets/Server_Side_Request_Forgery_Prevention_Cheat_Sheet.html)
- [OWASP prompt injection prevention](https://cheatsheetseries.owasp.org/cheatsheets/LLM_Prompt_Injection_Prevention_Cheat_Sheet.html)
- [MDN iframe embedding policy](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Security-Policy/frame-ancestors)
- [MDN cross-window messaging](https://developer.mozilla.org/en-US/docs/Web/API/Window/postMessage)
- [Stripe usage metering](https://docs.stripe.com/billing/subscriptions/usage-based/recording-usage-api)
