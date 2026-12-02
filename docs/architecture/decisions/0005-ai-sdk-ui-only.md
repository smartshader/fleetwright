# 0005: The AI SDK drives the UI only

- **Status:** Accepted
- **Date:** 2026-12-02
- **Issue:** #1

## Context

The UI shows live agent output. Vercel's AI SDK has Svelte bindings and a
stream format that fits, but its usual pattern has a web server route call the
model, which would put business logic and provider calls in the web layer.

## Decision

The AI SDK is used in `web/` and `packages/ui` to render streamed views. The
Rust API emits run events in the SDK's stream format over server-sent events.
SvelteKit server routes hold no business logic and never call a model provider.

## Consequences

- The web layer stays a thin client of the API.
- The API must produce the SDK's stream format, which ties it to that format's
  versions.
- The SDK's chat class is conversation-shaped. The run log may need a small
  custom reader of the same stream instead.

## Alternatives considered

- **Use the SDK on the server too:** fastest to start, breaks the layering.
- **No SDK, hand-written streaming:** full control, more UI code to maintain.
