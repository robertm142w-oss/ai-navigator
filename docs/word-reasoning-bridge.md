# The Word — optional external reasoning bridge

Status: **implemented as an isolated adapter; not deployed or connected to the production Worker**.

## Purpose

Provide a removable server-side adapter for the OpenRouter free-model router. It can help The Word reason, research, and draft reviewable code proposals while the existing local and Cloudflare Workers AI paths remain available.

The adapter is deliberately separate from the Android app and does not contain a browser-facing API key.

## Integration contract

The production The Word Worker must:

1. Authenticate the existing private workspace/session before reaching this adapter.
2. Check explicit per-request permission before forwarding any user question, conversation history, or selected memory to an external provider. Default to no external forwarding when permission is absent.
3. Import `cloudflare/word-reasoning-bridge.mjs` and call `runOpenRouterReasoning(env, messages)` only after those checks.
4. Store `OPENROUTER_API_KEY` as a Cloudflare Worker secret. Never put it in source, browser storage, a URL, logs, D1, or an APK.
5. Keep the provider optional. If it is disabled, unconfigured, rate-limited, or unavailable, fall back to the existing Workers AI/local path without blocking core app functions.
6. Return provider output as an untrusted proposal. Do not execute returned code, alter files, deploy, change signing configuration, or write shared knowledge automatically.
7. Require the existing owner review/approval process before any proposed software change becomes part of The Word.
8. Provide a provider-off switch and a removal path that does not alter existing memory, app identity, permissions, or local features.

## Guardrails in this adapter

- Fixed OpenRouter endpoint and `openrouter/free` model alias.
- Server-side secret only.
- User/assistant text messages only; fixed system instruction owned by the server.
- Maximum 12 messages, 4,000 characters per message, and 12,000 characters total.
- 45-second request timeout.
- No tool calls, code execution, file access, database writes, or logging of prompts/secrets.
- Provider errors are returned without forwarding response bodies or credentials.

## Important deployment boundary

The currently deployed `asrm-the-word` Worker source and its authentication/consent implementation were not present in the connected GitHub repositories during this pass. The private `asrm` repository contains the separate `asrm-movie-worker`, which must not be repurposed for The Word. Therefore this adapter must not be deployed as a replacement Worker or wired into a guessed endpoint. Integrate it into the existing authenticated The Word Worker only after its actual source is available.

## Zero-cost policy

Use only the provider's free model route and its published free allowance. Free availability and quotas can change; do not automatically switch to paid models or create paid fallback behavior. If the free route is unavailable, use the existing provider or offline capabilities.
