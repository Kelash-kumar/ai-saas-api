# M0 Development Baseline and Contracts

Date: 22 November 2026. Scope: development foundations for the chatbot SaaS.

M0 establishes executable contracts, configuration validation, test adapters and a synthetic evaluation corpus. Workspace tables and customer-facing chatbot endpoints start in M1 and later milestones. Deployment and container service provisioning are deferred at the user's request. Fresh development databases are permitted; existing identity migrations remain the reproducible baseline until their replacement is deliberately implemented.

## Baseline

| Check before M0 changes                                   | Result                                                                       |
| --------------------------------------------------------- | ---------------------------------------------------------------------------- |
| Backend typecheck and lint                                | Passed                                                                       |
| Backend unit tests                                        | 63 passed                                                                    |
| Backend PostgreSQL tests                                  | 105 passed across 8 suites                                                   |
| Backend build                                             | Passed                                                                       |
| Backend formatting                                        | Existing whitespace issue in `api-exception.filter.ts`; normalized during M0 |
| Frontend typecheck, lint, formatting and production build | Passed                                                                       |
| Frontend tests                                            | 45 passed                                                                    |
| Local database                                            | PostgreSQL 17; seven ordered identity/CRM migrations; no pending migrations  |
| Local pgvector                                            | Not available/installed; required when retrieval persistence starts          |

The unit/integration suites use deterministic fixtures or disposable databases. Never interpret these baseline results as a live-provider quality benchmark.

## Executable boundaries

| Contract                                                   | Canonical location                                         |
| ---------------------------------------------------------- | ---------------------------------------------------------- |
| Public chat events, safe error codes and citation payloads | `src/contracts/chat-v1.ts`                                 |
| Model and embedding ports                                  | `src/features/ai-providers/interfaces/ai-provider.port.ts` |
| Initial model and embedding profile                        | `src/features/ai-providers/model-registry.ts`              |
| Storage port                                               | `src/core/storage/object-storage.port.ts`                  |
| Durable job transport port                                 | `src/core/queue/job-queue.port.ts`                         |
| Crawler and document parser ports                          | `src/features/ingestion/interfaces/ingestion.port.ts`      |
| Bot settings validation                                    | `src/features/chatbots/contracts/chatbot-settings.ts`      |
| Source configuration validation                            | `src/features/knowledge/contracts/source-config.ts`        |
| Message admission input validation                         | `src/features/chat/contracts/message-input.ts`             |
| Browser streaming decoder                                  | Dashboard `lib/api/chat-stream.ts`                         |
| Test adapters                                              | `test/stubs/`                                              |

Contracts are not registered as live provider services. No provider SDK, provider credential, S3 account, Redis instance or external crawl is required to run contract tests. Test adapters live outside the production build. The text parser stub deliberately rejects PDFs, and signed uploads deliberately require a future real adapter.

The source validator checks payload shape and limits. It does not replace tenant ownership checks or M8's DNS, redirect and network egress policy. A structurally valid object key never authorizes reading another workspace's object.

## Model and embedding selection

- Initial chat candidate: OpenAI `gpt-5.4-mini-2026-03-17` through the planned Responses adapter. The explicit snapshot avoids silently following a moving model alias.
- Initial embedding profile: `text-embedding-3-small`, 1536 dimensions, profile key `openai:text-embedding-3-small:1536:v1`.
- Chat settings initially allow 64–4096 output tokens, default 1024. These are product limits below the provider's maximum.
- Unsupported controls, arbitrary model IDs and arbitrary provider endpoints are rejected. Temperature is not exposed in the initial model contract.
- Embeddings are independent of chat model selection. A new embedding profile requires a deliberate index migration/rebuild.
- Credentials and provider processing region remain backend deployment configuration. No region or compliance guarantee is assumed from the model name. Confirm account availability, region and current model support before enabling live traffic in M7.
- Current dependencies remain resolved by committed lockfiles. Use `npm ci`; add future SDKs with explicit versions only when their adapters are implemented.

The hash-based embedding stub checks dimensions, repeatability, cancellation and transport behavior. It is not a semantic embedding model and must not be used to claim retrieval accuracy. The chat stub's token counts are synthetic and must never be billed.

References checked for these selections: [chat snapshot](https://developers.openai.com/api/docs/models/gpt-5.4-mini), [embedding dimensions](https://developers.openai.com/api/docs/guides/embeddings), and [provider deprecations](https://developers.openai.com/api/docs/deprecations).

## Request and response contracts

Management REST routes retain `/api/v1`, the existing JWT principal and live permission checks. M1 adds workspace authorization; the current `Principal` must not be treated as a tenant membership claim. Platform roles remain separate from workspace roles. The proposed owner/editor/viewer matrix is in the [development plan](AI-CHATBOT-SAAS-DEVELOPMENT-PLAN.md).

The backend's existing successful JSON shape remains:

```json
{ "success": true, "data": {} }
```

List responses wrap the existing `{ data, meta }` pagination object inside that envelope. Existing errors contain `success`, `statusCode`, `message`, `errors`, `timestamp`, `path`, and optional `code`/`requestId`. SaaS errors add a code from `saasErrorStatus`; they do not expose stack traces, credentials or raw provider payloads. The Next.js same-origin proxy currently returns its established UI error shape; do not change existing authentication contracts incidentally.

Message input is exactly `{ requestId, content }`: a UUIDv4 idempotency key and a nonblank message of at most 8000 characters. Tenant, bot and conversation authorization comes from the scoped route/session, not additional untrusted ownership fields in the body. M6/M7 implement reservations, idempotency persistence and authorization before this input can trigger paid work.

Frontend management routes follow the planned `/w/[workspaceId]/bots/[botId]` dashboard tree. Hosted chat and embed routes belong outside the authenticated dashboard group. Current admin routes remain intact.

## Streaming protocol version 1

Use a fetch-based POST response with `Content-Type: text/event-stream`, `Cache-Control: no-store`, `X-Chat-Protocol: 1` and disabled reverse-proxy buffering. Native `EventSource` is not the POST transport. Normal pre-stream rejection uses the JSON HTTP error contract; after streaming starts, errors use a safe terminal protocol event.

Each event has one `event:` name and JSON `data:` payload, followed by a blank line. The event name is not repeated in the JSON data. For example:

```text
event: delta
data: {"text":"Hello"}

```

| Event     | Data                                              | Sequence                                            |
| --------- | ------------------------------------------------- | --------------------------------------------------- |
| `started` | `requestId`, `conversationId`                     | Required first and exactly once                     |
| `delta`   | `text`                                            | Zero or more after started                          |
| `sources` | `citations`                                       | At most once, before terminal event                 |
| `usage`   | Nonnegative integer `inputTokens`, `outputTokens` | At most once when known; never invent missing usage |
| `done`    | `reason`: stop/length/cancelled                   | Terminal success/cancellation                       |
| `error`   | Allowlisted `code`, safe `message`, `retryable`   | Terminal failure                                    |

A terminal event ends the response. The decoder releases its reader immediately at a terminal event or on cancellation. A connection that ends without a terminal event is interrupted, not a completed answer. Colon-prefixed heartbeats are ignored. Unknown event names, invalid payloads, unsafe citation URLs, duplicate started/usage/sources events and oversized frames are rejected with a safe error.

Limits: maximum frame 65536 UTF-8 bytes, maximum delta 16384 characters, maximum 20 citations. UTF-8 characters and CRLF separators may cross network chunk boundaries. Reconnection/resume and automatic retry after output starts are not part of v1. The future request layer must provide an AbortSignal/timeout; the decoder alone does not authenticate, make requests or start a global loader.

Backend `encodeChatEvent` and frontend `readChatEvents` share the same payload validator. The backend encoder validates individual frames; M7 must enforce the producer's event sequence and single terminal event in its streaming orchestrator.

## Single source of truth

Edit the canonical protocol only in the API repository, then run:

```powershell
cd E:\ai-saas-api
npm run contracts:sync
npm run contracts:check
```

The sync command copies the portable contract into the sibling dashboard at `lib/contracts/chat-v1.generated.ts`. That generated file is committed and excluded from independent formatting. The check fails on drift. It intentionally requires both sibling repositories; a standalone API checkout can run its own tests without the dashboard. CI that validates both repositories should run the drift check after checking out both known revisions.

Do not maintain a second hand-written event definition in the frontend. A separately published contract package can replace this mechanism when repository release coordination requires it.

## Evaluation corpus

`test/fixtures/rag/corpus.json` contains 50 answerable and 20 unanswerable questions over five fictional source documents. Cases include product codes, allowance rules, source updates, public-widget boundaries, English and Roman Urdu questions. A separate workspace fixture contains a private sentinel that must never enter normal retrieval context.

The integrity test checks case uniqueness, expected evidence and tenant separation. M5 will run the real retrieval/provider evaluation and score citations/fallbacks. Parser-specific scanned PDFs, multipage tables and layout fixtures are added with the actual parser in M4; the current Markdown fixtures do not claim PDF parser coverage.

All facts and limits in the corpus describe a fictional test product. They are not production entitlements or customer promises. Do not seed them into customer workspaces.

## Local development commands

Use the existing local PostgreSQL helper and generated development auth keys for a fresh clone. Frontend and backend must be sibling directories for contract synchronization and the existing browser test harness.

```powershell
cd E:\ai-saas-api
npm ci --ignore-scripts
npm run auth:keys
npm run db:local
npm run db:migrate
npm run m0:inspect
npm run test:contracts
npm run contracts:check
npm run check:all

cd E:\ai-saas-dashboard
npm ci
npm run test:contracts
npm run check
```

Configure the ignored `.env` from each project's example as described in its existing working guide. Do not overwrite an existing environment file to follow this example. Application migrations are not applied automatically by the API. PostgreSQL integration/browser tests create disposable databases rather than treating the application database as a fixture.

`m0:inspect` is read-only and prints only PostgreSQL major version, vector availability and migration readiness. Its current local result is PostgreSQL 17, no pending identity migrations, and pgvector unavailable. Fresh database recreation is authorized when a later schema milestone needs it; M0 itself introduces no business tables.

Native PostgreSQL remains sufficient for M0/M1 tests. Actual vector persistence is a prerequisite for M4/M5; durable queue and private object storage adapters are prerequisites for M3's end-to-end ingestion. Provision those local development dependencies then, without treating deferred deployment work as completed now.

## Completion record

The development-scoped M0 exit gate consists of passing backend and frontend checks, passing new contract tests, a synchronized generated protocol, repeatable no-network stubs, a validated evaluation corpus and documented session/migration/route boundaries. Container/deployment verification and live-provider accuracy are explicitly outside this completion record.

See [M0 validation results](M0-VALIDATION.md) for the final command outcomes. Continue with M1 workspace ownership, tenant context and onboarding; do not expose chatbot generation routes before their authorization and quota milestones.
