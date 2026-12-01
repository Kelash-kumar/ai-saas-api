# M0 Validation Results

Validated on 22 November 2026 in the local Windows development environment with Node.js 26.13.0 and PostgreSQL 17. The installed Node version satisfies the existing package engine range; CI's additional Node 22/24 matrix was not run remotely.

## Final results

| Command                            | Result                                                                                                  |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------- |
| API `npm run check:all`            | Passed: typecheck, lint, formatting, 78 unit/contract tests, build and 105 PostgreSQL integration tests |
| API `npm run test:contracts`       | Passed: 15 new contract/fixture/stub tests, included in the 78 above                                    |
| Dashboard `npm run check`          | Passed: typecheck, lint, formatting, production build and 54 tests                                      |
| Dashboard `npm run test:contracts` | Passed: 9 standalone streaming tests, included in the 54 above                                          |
| API `npm run contracts:check`      | Passed: generated dashboard protocol matches canonical backend source                                   |
| API `npm run db:schema-check`      | Passed: current identity/CRM schema matches migrations                                                  |
| API `npm run m0:inspect`           | PostgreSQL 17; no pending migrations; vector extension unavailable/not installed                        |

The existing backend whitespace issue in `src/common/errors/api-exception.filter.ts` was recorded in the baseline and corrected without changing its behavior. No new dependencies or paid API calls were required. The only application-code changes are contracts, validation, ports and the separately reusable browser stream decoder; no chatbot or workspace endpoint is exposed yet.

## Covered cases

- Unknown model/settings, unsupported controls, unsafe appearance values and malformed source/message payloads are rejected.
- Provider/storage/crawler/parser fakes run without credentials or network access. Storage fixtures copy byte buffers rather than sharing mutable backing data.
- SSE framing handles byte-by-byte Urdu/UTF-8 input, CRLF and comments; malformed, duplicate, oversized and truncated events fail safely.
- Aborting a pending stream releases the reader. Terminal error payloads expose only the allowlisted public contract.
- The fictional evaluation corpus contains 50 answerable and 20 fallback cases, with expected evidence and a separate tenant sentinel. Integrity tests do not claim measured RAG answer quality.
- Existing authentication, authorization, recovery, mail delivery, CRM, themes, loading and browser flows continue to pass their existing suites.

## Deferred prerequisites

Deployment and Docker/container service setup are deferred as requested. Live AI adapters, real PDF/OCR parsing, real crawling, signed object uploads, durable job execution and vector retrieval belong to their later milestones. The real storage/queue services must exist before M3 ingestion acceptance, and pgvector must be installed before M4/M5 vector persistence and retrieval acceptance.

Fresh development database recreation is authorized when needed by a later milestone. M0 introduces no migrations and does not require a reset. Continue with [M1 in the development plan](AI-CHATBOT-SAAS-DEVELOPMENT-PLAN.md#m1-workspace-ownership-and-customer-onboarding).
