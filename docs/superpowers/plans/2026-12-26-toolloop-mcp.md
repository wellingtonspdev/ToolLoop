# ToolLoop MCP Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox syntax.

**Goal:** Expose a single read-only catalog tool over stdio with verified REST integration.

**Architecture:** Isolated `apps/mcp` ESM workspace. Strict input/output contracts and a fixed loopback HTTP client. MCP server delegates to the adapter, retaining backend authorization.

**Tech Stack:** Node >=22, pnpm 10, TypeScript, MCP server/client v2, Zod, node:test.

**Spec:** `docs/superpowers/specs/2026-12-26-toolloop-mcp-design.md`

## Global Constraints
Only GET /v1/tools, loopback URL, fixed process bearer token, no redirects, no writes, no public listener, no paid calls, safe errors, no raw upstream fields.

## Review Focus
Invalid/extra input, unsafe URL/redirect, upstream denied or malformed/oversized response, timeout, unknown/admin method, protocol stdout integrity.

### Task 1: capture contract and REST behavior
- [x] Red: tests for `readConfig` and `CatalogClient.list()` with local HTTP fixture, including exact query/auth, input range, invalid URL, 401/403, refused redirect, malformed payload and timeout.
- [x] Green: implement `config.ts`, `catalog.ts` with Zod strict input and sanitized structured output, finite timeout, explicit error codes. Run `pnpm --filter @toolloop/mcp test`.
### Task 2: MCP protocol
- [x] Red: actual stdio client handshake, list tools, valid structured call, unknown mutation, invalid args, upstream denial/timeout; ensure requests stay GET catalogue.
- [x] Green: `server.ts` exports factory, `index.ts` runs serveStdio, stderr only logs. Run MCP tests/typecheck/build.
### Task 3: repo integration
- [x] Extend workspace root build/test and CI for MCP. Add reproducible smoke against real seeded API, docs and Inspector call. Verify full available suite, record blockers honestly. Prepare only local review patch and candidate draft; no push/submission.
