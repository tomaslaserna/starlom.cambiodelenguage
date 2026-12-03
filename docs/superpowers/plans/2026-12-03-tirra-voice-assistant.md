# LA TIRRA Voice Assistant Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a global floating LA TIRRA assistant for every authenticated staff user, with mobile/desktop audio capture, server transcription, conversational answers, and explicitly confirmed reminder/prospect creation.

**Architecture:** `ModulePage` mounts one client-side assistant shell which reuses the existing supervisor chat transport and memory. Audio is recorded in the browser, validated/transcribed by a Node route through AI Gateway, then reviewed by the operator before being sent. New agent tools create short-lived, tenant-scoped action proposals; a separate confirmation endpoint rechecks permissions and executes existing calendar/lead services exactly once.

**Tech Stack:** Next.js 16 App Router, React 19, TypeScript, AI SDK 7/AI Gateway, PostgreSQL/Supabase migrations, `MediaRecorder`, `music-metadata`, Node test runner.

**Spec:** `docs/superpowers/specs/2026-12-03-tirra-voice-assistant-design.md`

## Global Constraints

- The launcher is available to every authenticated internal staff user on `ModulePage`, independent of `crm.ver`.
- Questions remain read-only; only `calendar_reminder` and `prospect_create` are writable in v1.
- Every write requires explicit confirmation and a fresh server-side permission check.
- Audio is never persisted; proposal audit data is retained for 90 days.
- Audio limit is 90 seconds and 12 MB; accepted browser containers are WebM, Ogg, and MP4.
- Dates and times are interpreted and displayed in `America/Buenos_Aires`.
- Existing user files and unrelated dirty-worktree changes must remain untouched.

## Review Focus

- Safari/iOS may emit MP4 while Chrome emits WebM: tests must prove MIME normalization and route acceptance for both.
- A denied or missing microphone must leave typed chat fully usable: the recorder/UI task owns this test.
- A double click, retry, or reconnect must execute a proposal only once: the proposal-store task owns this test.
- A prospect with the same normalized phone, email, or strong name match must not be silently duplicated: the action-execution task owns this test.
- A user may use LA TIRRA but lack `crm.ver`: the chat-access and confirmation-route tasks must prove read access succeeds while prospect confirmation returns 403.

---

### Task 1: Persistent, idempotent action proposals

**Files:**
- Create: `supabase/migrations/20261203140000_tirra_action_proposals.sql`
- Create: `apps/web/src/lib/supervisor-lab/action-proposal-domain.ts`
- Create: `apps/web/src/lib/supervisor-lab/action-proposals.ts`
- Create: `apps/web/scripts/tirra-action-proposal-domain.test.mjs`
- Create: `apps/web/scripts/tirra-action-proposal-schema.test.mjs`
- Modify: `apps/web/package.json`

**Interfaces:**
- Produces: `TirraActionType = "calendar_reminder" | "prospect_create"`.
- Produces: `parseTirraActionPayload(actionType, value)` and `parseTirraConfirmation(value)` as the only payload validators.
- Produces: `createActionProposal(session, input)`, `getActionProposal(session, id)`, `cancelActionProposal(session, id)`, and `confirmActionProposal(session, id, confirmation)`.
- `confirmActionProposal` accepts an injected executor `(proposal, confirmation) => Promise<TirraActionResult>` so idempotency is transactionally owned by the store rather than by routes.

- [ ] **Step 1: Write the failing domain and schema tests**

Assert that only the two approved action types and bounded fields are accepted; malformed dates, missing prospect names, oversized text, unknown fields, and client-supplied status/result are rejected. Assert the migration contains tenant/company ownership, user ownership, JSON object checks, status enum, 15-minute proposal expiry, 90-day retention metadata/indexes, RLS, least-privilege grants, and an idempotent confirmation constraint/locking strategy.

- [ ] **Step 2: Run tests to verify RED**

Run: `node --test scripts/tirra-action-proposal-domain.test.mjs scripts/tirra-action-proposal-schema.test.mjs`

Expected: FAIL because the domain, store, and migration do not exist.

- [ ] **Step 3: Implement the migration and pure validators**

Use a `tirra_action_proposals` table scoped by `(empresa_id, user_id)`, with `status` in `pending|confirmed|cancelled|expired|failed`, immutable `action_type`, `transcript`, and `payload`, plus `result`, `error_message`, `expires_at`, `purge_after`, and confirmation timestamps. Default `expires_at` to 15 minutes and `purge_after` to 90 days.

- [ ] **Step 4: Implement the proposal store with row locking**

`confirmActionProposal` must lock the row, return the stored result for an already-confirmed row, reject cancelled/expired rows, execute once, and persist success/failure. Lazily purge rows past `purge_after` during proposal creation without touching pending rows.

- [ ] **Step 5: Run focused tests to verify GREEN**

Run: `node --test scripts/tirra-action-proposal-domain.test.mjs scripts/tirra-action-proposal-schema.test.mjs`

Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add supabase/migrations/20261203140000_tirra_action_proposals.sql apps/web/src/lib/supervisor-lab/action-proposal-domain.ts apps/web/src/lib/supervisor-lab/action-proposals.ts apps/web/scripts/tirra-action-proposal-domain.test.mjs apps/web/scripts/tirra-action-proposal-schema.test.mjs apps/web/package.json
git commit -m "feat: add audited Tirra action proposals"
```

### Task 2: Audio validation and server transcription

**Files:**
- Create: `apps/web/src/lib/supervisor-lab/audio-input.ts`
- Create: `apps/web/src/app/api/supervisor-lab/transcribe/route.ts`
- Create: `apps/web/scripts/tirra-audio-input.test.mjs`
- Create: `apps/web/scripts/tirra-transcription-route.test.mjs`
- Modify: `apps/web/package.json`
- Modify: `apps/web/package-lock.json`

**Interfaces:**
- Produces: `TIRRA_AUDIO_MAX_BYTES`, `TIRRA_AUDIO_MAX_DURATION_SECONDS`, `normalizeAudioMediaType(value)`, and `validateAudioMetadata({ mediaType, bytes, durationSeconds })`.
- Produces: `POST /api/supervisor-lab/transcribe` multipart contract with `audio` and a JSON `{ ok, transcript }` response.
- Uses: `transcribe` from `ai`, model `process.env.SUPERVISOR_TRANSCRIPTION_MODEL || "openai/gpt-4o-mini-transcribe"`.

- [ ] **Step 1: Write failing audio-domain tests**

Assert WebM/Ogg/MP4 aliases normalize correctly; unknown media, empty audio, >12 MB, and >90 seconds fail with clear errors; exact limits pass.

- [ ] **Step 2: Run the domain test to verify RED**

Run: `node --test scripts/tirra-audio-input.test.mjs`

Expected: FAIL because `audio-input.ts` does not exist.

- [ ] **Step 3: Implement audio validation and add `music-metadata`**

Keep validation pure. Use `music-metadata` only in the server route to verify actual duration from the uploaded buffer; never trust a client duration field.

- [ ] **Step 4: Write the failing route contract test**

Assert the route requires `requireApiSession()` without CRM permission, enforces multipart/file limits before transcription, uses the configured/default transcription model, requests Spanish, and does not write audio to disk, Storage, or a database.

- [ ] **Step 5: Run the route test to verify RED**

Run: `node --test scripts/tirra-transcription-route.test.mjs`

Expected: FAIL because the route is absent.

- [ ] **Step 6: Implement `POST /api/supervisor-lab/transcribe`**

Use the request `FormData`, buffer in memory, inspect duration, call `transcribe`, trim/validate the returned text, and return Spanish API errors through `handleApiError`. Add a Starlim vocabulary prompt without forcing words into the result.

- [ ] **Step 7: Run focused tests to verify GREEN**

Run: `node --test scripts/tirra-audio-input.test.mjs scripts/tirra-transcription-route.test.mjs`

Expected: PASS.

- [ ] **Step 8: Commit**

```bash
git add apps/web/src/lib/supervisor-lab/audio-input.ts apps/web/src/app/api/supervisor-lab/transcribe/route.ts apps/web/scripts/tirra-audio-input.test.mjs apps/web/scripts/tirra-transcription-route.test.mjs apps/web/package.json apps/web/package-lock.json
git commit -m "feat: transcribe Tirra voice messages"
```

### Task 3: Open LA TIRRA chat to all internal users and add proposal tools

**Files:**
- Create: `apps/web/src/lib/supervisor-lab/action-tools.ts`
- Create: `apps/web/scripts/tirra-action-tools.test.mjs`
- Modify: `apps/web/src/app/api/supervisor-lab/chat/route.ts`
- Modify: `apps/web/src/lib/supervisor-lab/agent.ts`
- Modify: `apps/web/src/app/supervisor-lab/page.tsx`
- Modify: `apps/web/scripts/supervisor-lab-wiring.test.mjs`

**Interfaces:**
- Consumes: `createActionProposal` and payload schemas from Task 1.
- Produces agent tools `proposeReminder` and `proposeProspect`; each returns `{ proposal, duplicates?, sources }` and never performs the final write.
- Keeps existing `createSupervisorTools` read-only so its safety test remains meaningful.

- [ ] **Step 1: Write failing access and proposal-tool tests**

Assert chat GET/POST/DELETE and the full LA TIRRA page require a staff session but not `CRM_READ_PERMISSION`; assert `action-tools.ts` exposes only the two proposal tools, persists through `createActionProposal`, and contains no calendar/lead insert itself. Add the review-focus case for a staff user without CRM access.

- [ ] **Step 2: Run focused tests to verify RED**

Run: `node --test scripts/supervisor-lab-wiring.test.mjs scripts/tirra-action-tools.test.mjs`

Expected: FAIL because access is still CRM-gated and action tools do not exist.

- [ ] **Step 3: Relax chat/page access to authenticated staff**

Replace the CRM permission gate with `requireApiSession()`/`requireStaffSession()` while retaining AI availability checks and tenant-scoped memory.

- [ ] **Step 4: Implement proposal-only tools and agent instructions**

Register the tools in `createStarlimSupervisorAgent`. Instruct the agent to answer read questions normally, use proposal tools only when all required data is clear, ask for missing/ambiguous data, and never claim a proposed action was executed. Remove/replace the blanket “solo lectura” sentence without weakening the restrictions on other operations.

- [ ] **Step 5: Run focused tests to verify GREEN**

Run: `node --test scripts/supervisor-lab-wiring.test.mjs scripts/tirra-action-tools.test.mjs`

Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add apps/web/src/lib/supervisor-lab/action-tools.ts apps/web/scripts/tirra-action-tools.test.mjs apps/web/src/app/api/supervisor-lab/chat/route.ts apps/web/src/lib/supervisor-lab/agent.ts apps/web/src/app/supervisor-lab/page.tsx apps/web/scripts/supervisor-lab-wiring.test.mjs
git commit -m "feat: let Tirra propose confirmed actions"
```

### Task 4: Confirm/cancel proposals and execute existing services

**Files:**
- Create: `apps/web/src/lib/supervisor-lab/action-execution.ts`
- Create: `apps/web/src/app/api/supervisor-lab/actions/[id]/route.ts`
- Create: `apps/web/scripts/tirra-action-execution.test.mjs`
- Create: `apps/web/scripts/tirra-action-route.test.mjs`
- Modify: `apps/web/src/lib/leads.ts`

**Interfaces:**
- Consumes: `confirmActionProposal`, `cancelActionProposal`, `createTask`, `createLead`, and `CRM_READ_PERMISSION`.
- Produces: `executeTirraAction(session, proposal, confirmation): Promise<TirraActionResult>`.
- Produces: `GET /api/supervisor-lab/actions/:id`, `POST` confirm, and `DELETE` cancel.
- Confirmation accepts only `{ decision: "confirm" | "confirm_duplicate" }`; it cannot replace proposal fields.

- [ ] **Step 1: Write failing execution tests**

Assert reminder execution delegates to `createTask`; prospect execution delegates to `createLead`; prospect execution requires CRM access; reminder execution is available to any staff user; result links point to `/calendar` or `/crm/leads`; duplicate detection normalizes phone/email and performs a conservative name match.

- [ ] **Step 2: Run execution tests to verify RED**

Run: `node --test scripts/tirra-action-execution.test.mjs`

Expected: FAIL because the execution service does not exist.

- [ ] **Step 3: Implement duplicate lookup and action execution**

Add a tenant-scoped `findLeadDuplicates` helper to `leads.ts`. Recheck duplicates immediately before creation. If matches exist and decision is not `confirm_duplicate`, return a conflict with the matches; never merge automatically. Recheck `CRM_READ_PERMISSION` immediately before prospect creation.

- [ ] **Step 4: Write failing route tests**

Assert session/company/user scoping, immutable payloads, GET recovery after reconnect, DELETE cancellation, expired proposal handling, 403 for prospect confirmation without CRM permission, and repeated POST returning the stored first result without a second write.

- [ ] **Step 5: Run route tests to verify RED**

Run: `node --test scripts/tirra-action-route.test.mjs`

Expected: FAIL because the route is absent.

- [ ] **Step 6: Implement the action route**

Use API response helpers, strict body-size/shape validation, the transactional store, and the execution service. Revalidate `/calendar`, `/`, `/crm/leads`, and `/sales-engine` only after successful writes.

- [ ] **Step 7: Run focused tests to verify GREEN**

Run: `node --test scripts/tirra-action-execution.test.mjs scripts/tirra-action-route.test.mjs`

Expected: PASS.

- [ ] **Step 8: Commit**

```bash
git add apps/web/src/lib/supervisor-lab/action-execution.ts apps/web/src/app/api/supervisor-lab/actions/[id]/route.ts apps/web/scripts/tirra-action-execution.test.mjs apps/web/scripts/tirra-action-route.test.mjs apps/web/src/lib/leads.ts
git commit -m "feat: confirm Tirra reminders and prospects"
```

### Task 5: Shared chat controller and action cards

**Files:**
- Create: `apps/web/src/components/tirra/tirra-chat-controller.ts`
- Create: `apps/web/src/components/tirra/tirra-conversation.tsx`
- Create: `apps/web/src/components/tirra/tirra-action-card.tsx`
- Create: `apps/web/scripts/tirra-chat-ui.test.mjs`
- Modify: `apps/web/src/app/supervisor-lab/supervisor-chat.tsx`
- Modify: `apps/web/src/lib/supervisor-lab/agent.ts`

**Interfaces:**
- Produces: `useTirraChat()` with shared transport/history, `submitText`, `busy`, `stop`, `startNewConversation`, and action-confirm/cancel helpers.
- Produces: `<TirraConversation variant="page|floating" />`.
- Consumes proposal tool output and action routes from Tasks 3–4.

- [ ] **Step 1: Write failing UI/controller tests**

Assert the page and floating variants use the same endpoint/history controller; proposal tool parts render a structured card; no write occurs from a render/effect; confirm/cancel are explicit buttons; duplicate conflict changes the confirm copy to `Crear de todas formas`; confirmed cards show the returned link.

- [ ] **Step 2: Run the UI test to verify RED**

Run: `node --test scripts/tirra-chat-ui.test.mjs`

Expected: FAIL because shared chat components do not exist.

- [ ] **Step 3: Extract the chat controller without behavior changes**

Move transport, 48-hour memory restore, timeout, retry, scrolling, clearing, and submission from `SupervisorChat` into `useTirraChat`. Keep one controller instance per mounted assistant surface.

- [ ] **Step 4: Implement shared conversation and action cards**

Render existing text/source/tool states plus proposal cards. POST/DELETE only from explicit button handlers. After success, update the card locally and refresh proposal state with GET on uncertain network outcomes.

- [ ] **Step 5: Refactor the full-page chat to use shared components**

Preserve current layout, keyboard behavior, timeout copy, markdown rendering, and history semantics.

- [ ] **Step 6: Run focused and existing supervisor tests to verify GREEN**

Run: `node --test scripts/tirra-chat-ui.test.mjs scripts/supervisor-lab-wiring.test.mjs scripts/supervisor-message-compact.test.mjs scripts/supervisor-answer-recovery.test.mjs`

Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add apps/web/src/components/tirra/tirra-chat-controller.ts apps/web/src/components/tirra/tirra-conversation.tsx apps/web/src/components/tirra/tirra-action-card.tsx apps/web/scripts/tirra-chat-ui.test.mjs apps/web/src/app/supervisor-lab/supervisor-chat.tsx apps/web/src/lib/supervisor-lab/agent.ts
git commit -m "refactor: share Tirra conversation UI"
```

### Task 6: Recorder, floating launcher, and responsive assistant panel

**Files:**
- Create: `apps/web/src/components/tirra/use-audio-recorder.ts`
- Create: `apps/web/src/components/tirra/tirra-composer.tsx`
- Create: `apps/web/src/components/tirra/tirra-floating-assistant.tsx`
- Create: `apps/web/scripts/tirra-audio-recorder.test.mjs`
- Create: `apps/web/scripts/tirra-floating-ui.test.mjs`
- Modify: `apps/web/src/components/module-page.tsx`
- Modify: `apps/web/src/components/ui/app-icon.tsx`

**Interfaces:**
- Produces: `useAudioRecorder({ maxSeconds: 90 })` state `idle|requesting|recording|stopped|error`, duration, blob/media type, and `start|stop|cancel|reset`.
- Produces: `<TirraFloatingAssistant />`, mounted once per `ModulePage`.
- Consumes: `/api/supervisor-lab/transcribe` and `<TirraConversation variant="floating" />`.

- [ ] **Step 1: Write failing recorder tests**

Assert supported MIME preference includes WebM then Ogg/MP4 fallback, tracks stop on stop/cancel/unmount, 90 seconds auto-stops, permission rejection exposes an error without disabling text, and an empty recording is rejected.

- [ ] **Step 2: Run recorder tests to verify RED**

Run: `node --test scripts/tirra-audio-recorder.test.mjs`

Expected: FAIL because the hook is absent.

- [ ] **Step 3: Implement the recorder hook and microphone icon**

Add `microphone` to `AppIconName`; keep browser APIs behind capability checks and clean timers/tracks in every exit path.

- [ ] **Step 4: Write failing floating UI tests**

Assert `ModulePage` mounts exactly one launcher; it is absent from public shells by construction; desktop uses a right-side dialog and mobile a bottom sheet above `SellerMobileNavigation`/safe area; controls are at least 44 px; text chat remains available; transcript is editable before send; recording/transcribing states are announced; `Escape`, focus management, and reduced motion are handled.

- [ ] **Step 5: Run floating UI tests to verify RED**

Run: `node --test scripts/tirra-floating-ui.test.mjs`

Expected: FAIL because the launcher/panel do not exist.

- [ ] **Step 6: Implement composer and floating assistant**

Record, stop, send multipart for transcription, show an editable review, and only then call `submitText`. Use a portal to `document.body` so sticky/backdrop-filter ancestors cannot clip the panel. Position the mobile button above the existing bottom navigation and safe area.

- [ ] **Step 7: Run focused tests to verify GREEN**

Run: `node --test scripts/tirra-audio-recorder.test.mjs scripts/tirra-floating-ui.test.mjs scripts/calendar-quick-add-ui.test.mjs`

Expected: PASS.

- [ ] **Step 8: Commit**

```bash
git add apps/web/src/components/tirra/use-audio-recorder.ts apps/web/src/components/tirra/tirra-composer.tsx apps/web/src/components/tirra/tirra-floating-assistant.tsx apps/web/scripts/tirra-audio-recorder.test.mjs apps/web/scripts/tirra-floating-ui.test.mjs apps/web/src/components/module-page.tsx apps/web/src/components/ui/app-icon.tsx
git commit -m "feat: add floating Tirra voice assistant"
```

### Task 7: Full verification and operational documentation

**Files:**
- Create: `docs/operations/tirra-voice-assistant.md`
- Modify: `apps/web/.env.example`
- Modify: `apps/web/package.json`

**Interfaces:**
- Documents: `SUPERVISOR_TRANSCRIPTION_MODEL`, microphone requirements, proposal retention, supported actions, permission behavior, and rollback/disable procedure.
- Adds: `test:tirra-voice` script covering all new focused tests.

- [ ] **Step 1: Write the operational guide and environment example**

Document the default model, HTTPS/microphone requirement, no-audio-retention guarantee, 90-day action audit, all-staff availability, CRM-only prospect confirmation, and typed-chat fallback.

- [ ] **Step 2: Add and run the focused suite**

Run: `npm run test:tirra-voice`

Expected: all new tests PASS.

- [ ] **Step 3: Run the entire application suite**

Run: `npm test`

Expected: all tests PASS with no hidden failure.

- [ ] **Step 4: Run lint and production build**

Run: `npm run lint`

Expected: no new errors.

Run: `npm run build`

Expected: Next.js build, TypeScript, and static generation PASS.

- [ ] **Step 5: Manual browser/PWA verification**

Verify on desktop Chrome and a mobile viewport/PWA: open/close, text question, microphone permission rejection, WebM/MP4 recording path where available, transcript edit, reminder proposal/confirm, prospect proposal/duplicate warning/confirm, user without CRM permission, double confirmation, reconnect recovery, keyboard focus, safe-area placement, and no clipping inside the sticky header.

- [ ] **Step 6: Commit**

```bash
git add docs/operations/tirra-voice-assistant.md apps/web/.env.example apps/web/package.json
git commit -m "docs: document Tirra voice assistant"
```

## Self-review

- **Spec coverage:** Global web/mobile launcher, audio capture/transcription/review, shared chat memory, direct answers, confirmed reminders/prospects, all-staff access, permission rechecks, idempotency, duplicate protection, 90-day audit, no audio storage, responsive/accessibility behavior, and failure recovery are each assigned to a task.
- **Step scan:** Every production step follows a failing focused test; schema, domain, route, agent, execution, chat, recorder, and shell concerns are separated at reviewable boundaries.
- **Type consistency:** Tasks consistently use `TirraActionType`, `TirraActionResult`, `calendar_reminder`, `prospect_create`, `confirm`, and `confirm_duplicate`.
- **Review focus:** Each of the five high-risk cases is pinned to a named test-owning task.
- **Proportion:** The plan specifies interfaces and assertions without embedding production implementations.
