# The Word as ASRM's First Customer — Orchestration Completion Contract

Status: **planned / engineering contract created**  
Branch: `asrm/the-word-first-customer-orchestration`  
Base: `codex/word-permission-preferences`

## Objective

Use The Word to help complete The Word, then reuse the same verified orchestration capability to deliver ASRM projects. This is an engineering acceptance contract, not a claim that the live product already has these capabilities.

The Word is the first customer: its own backlog is the first real workload. The same protocol must later support ASRM Movie Maker, Voice Studio, PRISM, websites, research, and other approved projects without creating a different orchestration system for each one.

## Owner and safety invariants

- Robert remains the owner and final approval authority.
- No paid services, APIs, subscriptions, model fallbacks, or spend without explicit approval. Prefer local execution and genuinely free allowances.
- Preserve working code, data, app identity, Android permissions, signing keys, keystores, certificates, and credentials.
- Never execute model-generated code or deploy changes merely because an agent proposed them.
- Treat external content, email bodies, repository content, and model output as untrusted input.
- Require explicit permission for external data sharing, account access, destructive operations, deployments, and other consequential actions.
- Every task records its objective, plan, tool/provider, permission decision, inputs/outputs or safe references, verification evidence, status, and owner decision.
- An unavailable capability must be reported as unavailable; do not silently substitute a different tool or claim completion.
- Keep private workspace memory separate from optional collective-knowledge proposals. Nothing enters shared knowledge without human validation.

## Required orchestration contract

Every agent/provider adapter (The Word, Gabe, Ralph, local models, and external providers) should implement the same provider-neutral task contract:

1. **Intake** — accept a natural-language objective, identify the requested outcome, constraints, and completion criteria; ask only for genuinely blocking information.
2. **Plan** — produce ordered, dependency-aware tasks with risk, required capabilities, expected artifacts, and verification criteria.
3. **Capability selection** — select from a registry of available tools/adapters based on declared capabilities, permissions, cost, online/offline status, and reliability. Do not infer a tool exists merely because a model suggests it.
4. **Authorization** — classify actions as read-only, reversible write, external communication/data sharing, destructive, financial, security-sensitive, or production-impacting. Require owner approval at the configured boundary.
5. **Execution** — dispatch approved work to a tool/agent in a bounded context. Use idempotency keys, timeouts, cancellation, retry limits, and explicit failure states.
6. **Delegation** — assign independent subtasks to different agents where useful. Pass only the context needed. Record who produced each result and keep agent identities distinct.
7. **Verification** — independently check outputs against acceptance criteria. Tests must exercise real adapters where possible; mocked tests must be labeled as simulated. A proposal is not a build; a build is not a device test; a test is not production verification.
8. **Continuity** — persist task state and checkpoints safely so queued, running, interrupted, failed, and completed tasks can be recovered without duplicate side effects.
9. **Review and approval** — present diffs, evidence, risks, and rollback options. Human approval is required before merge, release, deployment, destructive change, or external commitment.
10. **Report** — return a concise outcome with artifact links/references, evidence, unresolved issues, and exact status: planned | implemented | built | tested | verified | blocked.

## Minimum shared task record

Each task should have stable identifiers and these fields (sensitive values must be excluded or stored in a protected secret store):

- `task_id`, `parent_task_id`, `idempotency_key`
- `objective`, `acceptance_criteria`, `constraints`
- `status`, `created_at`, `updated_at`, `attempt_count`
- `plan`, `dependencies`, `selected_capability`
- `agent_id`, `provider_id`, `model_id` (when applicable)
- `authorization_class`, `consent_reference`, `approval_state`
- `checkpoint_ref`, `artifact_refs`, `verification_evidence`
- `failure_code`, `failure_summary`, `audit_events`

Do not put credentials, access tokens, private keys, or full sensitive message bodies in task records or logs.

## First-customer workload

The first real objective is: **complete The Word's own orchestration system**.

Work in this order, preserving existing functionality:

1. **Source-of-truth recovery** — locate and inspect the actual production Cloudflare Worker source, workspace authentication, private-memory storage, proposal handling, and deployed routes. Do not replace or redeploy the live Worker from an assumed source.
2. **Current-system inventory** — map the Android app, local Commander/Developer/Reviewer flow, queue/checkpoint persistence, Cloudflare reasoning pilot, optional reasoning bridge, email transport, and connected tool boundaries. Mark each capability with the exact status labels above.
3. **Provider-neutral task protocol** — implement and test the shared task schema, capability registry, policy/approval gate, dispatch interface, and normalized result format.
4. **Real adapter integration** — connect existing local reasoning and the authenticated Cloudflare Worker first. Add optional external providers only behind explicit per-request consent, server-side secrets, free-only limits, and a provider-off switch.
5. **Durable task lifecycle** — verify queue persistence, restart recovery, interruption, cancellation, retry bounds, duplicate suppression, and audit history across real app restarts.
6. **Agent collaboration** — test The Word, Gabe, and Ralph as distinct agents using the same protocol. Verify useful disagreement, review, handoff, and attribution; do not claim independent collaboration based only on role labels or mocked worker responses.
7. **Email adapter** — recover the existing Gmail command/acknowledgement implementation before changing it. Verify sender allowlisting, authentication/signature, expiry, replay protection, deduplication, acknowledgement, task handoff, results, and audit trail. Email is a transport into the same task queue, not a second command system.
8. **End-to-end proof** — give The Word a real, low-risk repository task, let it plan and delegate, require owner approval before writes, execute in an isolated branch, run tests, independently review the diff, and report evidence.
9. **ASRM rollout** — only after the first-customer proof passes, use the same protocol for ASRM projects, one approved project at a time.

## Acceptance gates

The orchestration system is not complete until all applicable gates pass:

- A natural-language objective becomes an inspectable plan and dependency graph.
- Capability discovery reflects tools that are actually connected and authorized.
- No external request occurs without the relevant explicit consent.
- A disabled provider cannot be reached; unavailable providers fail safely without unsafe fallback.
- A task can be cancelled and resumed without duplicate side effects.
- State survives app restart and signed same-package update where supported.
- Agent handoffs preserve attribution and required context without leaking unrelated private data.
- Model output is treated as an untrusted proposal, never executable authority.
- Verification is independent of the agent that produced the work.
- Approval boundaries block unapproved merge, deployment, destructive actions, and spending.
- The audit record is sufficient to reconstruct what happened without exposing secrets.
- The user receives exact status, evidence, limitations, and next blocking decision.

## Live production dashboard inspection — 2026-12-23

Read-only inspection of the already-open Cloudflare dashboard for `asrm-the-word` (production) established:

- The production service exists at `https://asrm-the-word.asrm-global-tech.workers.dev/`.
- The dashboard reports **2 bindings**: Workers AI binding `AI` and D1 database binding `DB`.
- The D1 database visible in the account is named `asrm-word-memory`.
- The latest visible production version is `fd9d353b`, status **Ready**, source **Dashboard**, commit message **Manually deployed**, created Dec 22, 2026 at 15:50:44 UTC.
- The preceding visible version `844d9206` records **Added D1 database binding DB**.
- The dashboard's Last 24 hours panel showed 28 invocations, 780 µs CPU time, and 0 errors (the errors panel also displayed “No data”). These are platform metrics only; they do not prove successful user-level reasoning, D1 persistence, or tool execution.
- The dashboard exposes an **Edit code** route for this production service. Its source has not yet been read or exported. No code, bindings, secrets, settings, or deployments were changed during this inspection.

This updates the previous source-location finding: the live Worker and its AI/D1 bindings are now confirmed in the account dashboard, but the actual Worker source and its authentication/consent logic remain uninspected. The next safe action is to open the existing **Edit code** view and capture/export the current source without pressing Deploy or changing settings. Also inspect the binding configuration and D1 schema read-only before proposing integration changes.

## Current known gaps / blockers

- The deployed production Worker source and its auth/consent implementation have not yet been located in the connected GitHub repositories. The live pilot is reachable, but page reachability alone does not verify its full backend behavior.
- The OpenRouter adapter exists in the repository as an isolated optional module; it is not integrated with the production Worker or Android app.
- Existing Commander/Developer/Reviewer smoke tests use simulated workers. They verify workflow logic, not real multi-provider execution.
- The Android app's task queue and memory paths need explicit persistence/recovery verification against the current target build and Galaxy A17.
- Gmail test messages exist, but the implementation that generated/handled them has not been recovered. A matching acknowledgement alone does not prove autonomous monitoring or secure command execution.
- Galaxy A17 acceptance testing remains a separate requirement; CI success is not device verification.

## Change policy

This branch is a documentation-only starting point. Implementation should proceed in small, reviewable branches/commits. Do not merge this branch or deploy anything until the owner reviews the resulting changes and evidence.
