# iTime availability, presence, and chat duration implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use `superpowers:executing-plans` to implement this plan task-by-task in the current isolated worktree. Do not delegate unless the user asks for parallel agents.

**Goal:** Make team presence, chat acceptance, and automatic assignment reflect iTime and login state, while giving Dev controlled team overrides and accurate acceptance-duration reports.

**Architecture:** Keep iTime schedule decisions in the existing `itimeScheduleService`, login presence in `authService`, assignment policy in `assignmentService`, and interval accounting in `chatAcceptService`. Team status returns login presence and effective chat acceptance separately; automatic assignment requires a logged-in, accepting Customer Service admin. A server-side five-minute reconciler records automatic state transitions so reports do not depend on a browser being open.

**Tech Stack:** Next.js 16 App Router, TypeScript, MongoDB, existing SSO JWT/session collection, existing admin config and audit services, script-based Node/tsx behavior tests.

**Spec:** [2026-12-03-itime-availability-and-chat-duration-design.md](../specs/2026-12-03-itime-availability-and-chat-duration-design.md)

## Global Constraints

- Use `Asia/Bangkok` for work schedule evaluation, manual-pause expiry, and report boundaries.
- Only Customer Service enters automatic Round Robin; Sale Support and Technical Service remain available through explicit manual transfer or self-claim.
- Automatic assignment requires both an unexpired, non-revoked SSO session and effective chat acceptance.
- Any non-cancelled iTime leave item forces effective chat acceptance to false for its interval; a cancelled item does not.
- If no leave is recorded, do not infer an absence; keep scheduled availability unless the admin or Dev manually pauses it.
- A manual pause lasts through the next Bangkok midnight. OT starts closed and needs explicit date-specific opt-in after the configurable gap.
- Default business hours are 09:00–18:00; default OT gap is 30 minutes; iTime remains the source for each person's actual work intervals.
- Discover iTime changes every five minutes; manual changes are recorded at request time.
- Session duration totals include effective automatic and manual accepting/paused intervals and use explicit `as_of` boundaries.
- Unavailable handoff messages remain reviewer-gated and use the configured business hours.
- Do not read any `.env*` file or `มาแล้วจ้า.md`. Do not change chatbot core or bypass the existing SSO first-login auto-provisioning and Superadmin activation gate for unmatched iTime people.

## Review Focus

1. **Multiple logins:** one revoked device must not mark the admin offline while another session remains valid; cover in Task 2.
2. **Leave status and bounds:** pending leave closes acceptance, cancelled leave does not, and half-day end restores schedule eligibility; cover in Task 1.
3. **Clock and period boundaries:** sessions crossing Bangkok midnight/month/year boundaries contribute only their overlap and open sessions end at `as_of`; cover in Task 3.
4. **Unavailable iTime:** stale/missing API data must show schedule unknown and must not be interpreted as a leave; preserve manual-accept fallback and online gate; cover in Tasks 1 and 5.
5. **Manual versus automatic ownership:** explicit transfer can target non-CS without entering Round Robin, while automatic candidates stay CS-only; cover in Task 5.

---

## File map

- `ChatAdminWeb/src/backend/service/itimeScheduleService.ts` — iTime API cache, Bangkok date helpers, and current schedule eligibility. Extend the current policy owner for leave, break, OT gap, and OT opt-in.
- `ChatAdminWeb/src/backend/service/systemConfigService.ts` — typed persisted defaults and allowlisted business-hours/OT-gap settings.
- `ChatAdminWeb/src/backend/service/authService.ts` — existing SSO session create/revoke/read owner; add a batched online-admin query based on `expires_at` and `revoked`.
- `ChatAdminWeb/src/backend/service/assignmentService.ts` — automatic CS-only pool and separate explicit manual-transfer candidate list.
- `ChatAdminWeb/src/backend/service/chatAcceptService.ts` — effective accepting/paused intervals, reconciliation, and period aggregations.
- `ChatAdminWeb/src/app/api/team/chat-status/route.ts` — return independent online, accepting, schedule reason, and selected-period totals.
- `ChatAdminWeb/src/app/api/team/lunch-shift/route.ts` and new `ChatAdminWeb/src/app/api/team/admins/[adminId]/availability/route.ts` — self and Dev-managed lunch/chat/OT choices with server authorization and audit.
- `ChatAdminWeb/src/app/api/profile/accepting-chats/route.ts` — preserve self controls; reconcile session transitions immediately.
- `ChatAdminWeb/src/app/api/admin-config/route.ts` and `ChatAdminWeb/src/app/(console)/admin-config/page.tsx` — validate, persist, and edit business hours and OT gap.
- `ChatAdminWeb/src/app/api/assignment/reassign/route.ts` and `ChatAdminWeb/src/app/api/admin/conversations/[conversationId]/assign/route.ts` — keep direct manual assignment independent of Round Robin while enforcing active/effective target state.
- `ChatAdminWeb/src/backend/service/handoffBotService.ts` and `ChatAdminWeb/src/backend/service/reviewService.ts` — check CS-only automatic availability separately from reviewer-selected manual recipients.
- `ChatAdminWeb/src/instrumentation.ts` — start the server-side five-minute reconciliation loop in the existing web process.
- `ChatAdminWeb/src/components/team/LeaveCalendar.tsx` and `ChatAdminWeb/src/app/(console)/team/page.tsx` — filter cancelled leave, show separate Online and Accepting states, expose Dev controls and period totals.
- `ChatAdminWeb/scripts/test-itime-schedule.ts`, new `ChatAdminWeb/scripts/test-admin-session-presence.ts`, new `ChatAdminWeb/scripts/test-chat-accept-periods.ts`, new `ChatAdminWeb/scripts/test-team-availability-controls.ts`, new `ChatAdminWeb/scripts/test-assignment-availability.ts`, new `ChatAdminWeb/scripts/test-team-chat-status.ts`, and `ChatAdminWeb/scripts/test-handoff-bot.ts` — executable behavior coverage using existing script conventions.
- `docs/schema.md` and `ChatAdminWeb/docs/DATA_SCHEMA.md` — document profile fields, system settings, and session accounting.

## Task 1: Schedule evaluation and configurable hours

**Files:**
- Modify: `ChatAdminWeb/src/backend/service/itimeScheduleService.ts`
- Modify: `ChatAdminWeb/src/backend/service/systemConfigService.ts`
- Modify: `ChatAdminWeb/src/app/api/admin-config/route.ts`
- Modify: `ChatAdminWeb/src/app/(console)/admin-config/page.tsx`
- Test: `ChatAdminWeb/scripts/test-itime-schedule.ts`

**Interfaces:**
- Add `ScheduleAvailabilityReason = "working" | "lunch" | "leave" | "manual_pause" | "ot_gap" | "ot_closed" | "off_shift" | "unknown"`.
- Add `scheduleAvailabilityAt(user, nowUnix, options)` returning `{ accepting: boolean; reason: ScheduleAvailabilityReason; transitionAt?: number }`.
- `options` contains `lunchShift`, configured `businessHoursStart`, `businessHoursEnd`, integer `otGapMinutes`, `otOptInForDate`, `manualAccepting`, and `manualChatUntil`.
- A manual reopen restores acceptance only in a regular iTime interval; it cannot bypass leave or the OT gap and does not opt the admin into OT.
- Keep `scheduleWorkingNow` as the existing call surface, implemented through the new typed decision owner so current callers cannot drift.
- Add persisted settings `business_hours_start` (`"09:00"`), `business_hours_end` (`"18:00"`), and `ot_gap_minutes` (`30`) to system config and its editable allowlist.

- [x] **Step 1: Add failing schedule behavior cases** to `scripts/test-itime-schedule.ts`: pending leave blocks; a `cancelled` item does not block; morning leave returns scheduled availability after its end; missing leave preserves the normal shift; a 40-minute gap blocks until 18:40; OT returns closed without same-day opt-in and open with opt-in.
- [x] **Step 2: Run the schedule script and confirm the new assertions fail.**

```bash
cd ChatAdminWeb
node --import tsx scripts/test-itime-schedule.ts
```

- [x] **Step 3: Implement `scheduleAvailabilityAt` in the existing iTime service.** Check active leave intervals before work windows; exclude only cancellation status; apply the per-admin lunch, configurable gap, date-specific OT opt-in, and manual-pause expiry; return the next known transition timestamp so the session reconciler can record exact boundaries. Preserve the current stale/missing-iTime manual fallback at the caller.

```ts
const status = scheduleAvailabilityAt(user, nowUnix, options);
assert.equal(status.accepting, false);
assert.equal(status.reason, "leave");
```
- [x] **Step 4: Add typed defaults, allowlist, API validation, and admin-config controls.** Reject malformed `HH:mm`, end-at-or-before-start, and non-integer/negative OT gaps; preserve the 09:00/18:00/30 defaults.
- [x] **Step 5: Re-run schedule behavior and type checks.**

```bash
cd ChatAdminWeb
node --import tsx scripts/test-itime-schedule.ts
npx tsc --noEmit
```

## Task 2: Login presence separate from acceptance

**Files:**
- Modify: `ChatAdminWeb/src/backend/service/authService.ts`
- Modify: `ChatAdminWeb/src/app/api/team/chat-status/route.ts`
- Test: new `ChatAdminWeb/scripts/test-admin-session-presence.ts`

**Interfaces:**
- Add `getOnlineAdminIds(adminIds: string[], now?: Date): Promise<Set<string>>` in the existing auth owner.
- A qualifying session has `revoked !== true` and `expires_at > now`; any qualifying session keeps that admin online.
- Add `is_online: boolean` to every team status row. Keep `current_state` for accepting/paused/unknown; do not derive `is_online` from it.

- [x] **Step 1: Add failing presence cases** for a valid session, an expired session, a revoked session, two sessions where one remains valid, and an admin with no session.
- [x] **Step 2: Run the new presence script and confirm the new assertions fail.**

```bash
cd ChatAdminWeb
node --import tsx scripts/test-admin-session-presence.ts
```

- [x] **Step 3: Query the existing `sessions` collection by requested admin IDs, `revoked != true`, and `expires_at > now`.** Do not use `last_login_at` as presence, do not extend the eight-hour deadline from `last_activity_at`, and do not change SSO token/cookie lifetime.

```ts
const sessions = await coll.find({
  admin_id: { $in: adminIds }, revoked: { $ne: true }, expires_at: { $gt: now },
}).project<{ admin_id: string }>({ admin_id: 1 }).toArray();
```
- [x] **Step 4: Return `is_online` separately from the effective accepting state in `/api/team/chat-status`.** A logged-in admin can be online while paused, on leave, on lunch, or off-shift.
- [x] **Step 5: Re-run presence and TypeScript checks.**

```bash
cd ChatAdminWeb
node --import tsx scripts/test-admin-session-presence.ts
npx tsc --noEmit
```

## Task 3: Effective session transitions and period reports

**Files:**
- Modify: `ChatAdminWeb/src/backend/service/chatAcceptService.ts`
- Modify: `ChatAdminWeb/src/app/api/team/chat-status/route.ts`
- Modify: `ChatAdminWeb/src/instrumentation.ts`
- Test: new `ChatAdminWeb/scripts/test-chat-accept-periods.ts`

**Interfaces:**
- Add `transitionEffectiveSession(adminId, state, reason, effectiveAt, actor?)` to the existing chat-accept owner. It changes the open interval only when effective state changes and records the reason/source.
- Add `getPeriodStatsBatch(adminIds, start, end, asOf)` returning accepting/paused milliseconds and session counts per admin.
- The Team route accepts `period=day|month|year|range` plus a date or explicit `from`/`to`, and returns normalized bounds and `as_of`.

- [x] **Step 1: Add failing duration cases** for a five-minute session, an overnight session, the user example (five minutes plus twenty hours = twenty hours five minutes), an open session clipped at `as_of`, a month boundary, and a year boundary.
- [x] **Step 2: Run the new period script and confirm the boundary cases fail.**

```bash
cd ChatAdminWeb
node --import tsx scripts/test-chat-accept-periods.ts
```

- [x] **Step 3: Make session transitions idempotent.** Close the existing interval at the supplied effective transition time, avoid writing a new interval when state is unchanged, and record source (`manual`, `dev`, or `schedule`) plus reason. Manual actions use request time; known iTime boundaries use the returned leave/work boundary.
- [x] **Step 4: Implement Bangkok period bounds and overlap aggregation.** Query intervals that overlap `[start,end)`, clip each interval to that range and `asOf`, then sum accepting and paused time. Do not query only sessions whose `started_at` is after local midnight.

```ts
const clippedStart = Math.max(session.started_at.getTime(), start.getTime());
const clippedEnd = Math.min((session.ended_at ?? asOf).getTime(), end.getTime(), asOf.getTime());
const durationMs = Math.max(0, clippedEnd - clippedStart);
```
- [x] **Step 5: Wire the five-minute server reconciler from `instrumentation.register()`.** Read the Next.js 16 instrumentation guidance under `node_modules/next/dist/docs/` before editing this file. Reconcile all active admins server-side so schedule changes are logged even when Team and Calendar pages are closed. Keep one timer per server process; the current deployment runs one ChatAdminWeb instance.
- [x] **Step 6: Run the new period script and check the merged service types.**

```bash
cd ChatAdminWeb
node --import tsx scripts/test-chat-accept-periods.ts
npx tsc --noEmit
```

## Task 4: Dev controls and auditable manual state

**Files:**
- Modify: `ChatAdminWeb/src/backend/service/authService.ts`
- Modify: `ChatAdminWeb/src/app/api/team/lunch-shift/route.ts`
- Create: `ChatAdminWeb/src/app/api/team/admins/[adminId]/availability/route.ts`
- Modify: `ChatAdminWeb/src/app/api/profile/accepting-chats/route.ts`
- Modify: `ChatAdminWeb/src/backend/service/adminLogService.ts` only if the existing action type does not accept the required action names.

**Interfaces:**
- Store the current date's OT choice as `ot_accepting_date?: string` on the admin profile. Missing or non-today value means OT is closed.
- The Dev-managed PATCH accepts `{ lunch_shift?: "12" | "13"; accepting?: boolean; ot_accepting?: boolean }` and a validated target admin ID.
- Successful changes emit an `admin_logs` event with actor, actor role, target, old/new values, timestamp, and request ID. The audit wrapper records start/result.

- [x] **Step 1: Add failing cases** in `scripts/test-team-availability-controls.ts` for admin self-edit, Dev editing another admin, a normal admin being denied for another account, invalid lunch shifts, and audit metadata containing both actor and target.
- [x] **Step 2: Run the focused management behavior script and confirm authorization/audit cases fail.**

```bash
cd ChatAdminWeb
node --import tsx scripts/test-team-availability-controls.ts
```
- [x] **Step 3: Add server-side authorization and state writes.** Keep self-service lunch and receiving controls; require the existing Dev/Superadmin management policy when `adminId !== actor.admin_id`; never trust the client role or target fields.
- [x] **Step 4: Call the session transition owner immediately after a successful state change.** Preserve next-Bangkok-midnight manual pause behavior and record user versus Dev as the action source.
- [x] **Step 5: Re-run the focused cases and `npx tsc --noEmit`.**

## Task 5: CS-only automatic assignment and manual transfer separation

**Files:**
- Modify: `ChatAdminWeb/src/backend/service/assignmentService.ts`
- Modify: `ChatAdminWeb/src/backend/service/handoffBotService.ts`
- Modify: `ChatAdminWeb/src/backend/service/reviewService.ts`
- Modify: `ChatAdminWeb/src/app/api/assignment/reassign/route.ts`
- Modify: `ChatAdminWeb/src/app/api/admin/conversations/[conversationId]/assign/route.ts`
- Test: `ChatAdminWeb/scripts/test-handoff-bot.ts` and a focused assignment behavior script.

**Interfaces:**
- `listAutoAssignableAdmins(shop, source)` returns only active Customer Service admins who are online and effectively accepting.
- `listManualTransferCandidates(shop?, source?)` remains department-neutral and does not use the Round Robin cursor.
- Keep one shared validation for current admin state; do not duplicate leave/OT/online policy inside routes.

- [x] **Step 1: Add failing cases** in `scripts/test-assignment-availability.ts` proving only online, accepting Customer Service enters automatic pools; Sale Support and Technical never do; manual transfer candidates can include both; stale iTime uses the documented manual fallback; an offline CS admin is not an auto candidate.
- [x] **Step 2: Run the focused assignment script and confirm the new cases fail.**

```bash
cd ChatAdminWeb
node --import tsx scripts/test-assignment-availability.ts
```
- [x] **Step 3: Filter the existing `allAgentsOrdered`/pool owner by iTime `department === "Customer Service"`, `getOnlineAdminIds`, and `scheduleAvailabilityAt`.** Preserve shop/platform membership and round-robin cursor behavior among the remaining CS candidates.
- [x] **Step 4: Split call intent.** `handoffBotService` checks the CS auto list to decide whether an unavailable reply is needed; reviewer-selected handoff and explicit `/assignment/reassign` or `/admin/conversations/:id/assign` continue to use the manual list and accept non-CS admins when they meet the explicit manual-target rules.
- [x] **Step 5: Parameterize `unavailableHandoffAnswer(now, businessHours)`** and pass persisted start/end values. Keep after-hours wording distinct from “no CS admin currently available” during business hours.
- [x] **Step 6: Run assignment, handoff-bot, and TypeScript checks.**

```bash
cd ChatAdminWeb
node --import tsx scripts/test-assignment-availability.ts
node --import tsx scripts/test-handoff-bot.ts
npx tsc --noEmit
```

## Task 6: Team and Calendar UI

**Files:**
- Modify: `ChatAdminWeb/src/app/(console)/team/page.tsx`
- Modify: `ChatAdminWeb/src/components/team/LeaveCalendar.tsx`
- Modify: `ChatAdminWeb/src/app/api/team/schedule/route.ts` to preserve the three returned iTime departments and mapped admin rows.
- Modify: `ChatAdminWeb/src/app/api/team/chat-status/route.ts` for period query output from Task 3.
- Test: new `ChatAdminWeb/scripts/test-team-chat-status.ts`

- [x] **Step 1: Add a focused team-status presentation regression** in `scripts/test-team-chat-status.ts` that asserts login presence and acceptance are rendered independently, readable duration uses returned milliseconds, the three iTime departments are retained, and pending leave remains visible while cancelled leave is hidden.
- [x] **Step 2: Run the script before implementation and confirm the new presentation helper is missing; then rerun it after implementation.**

```bash
cd ChatAdminWeb
node --import tsx scripts/test-team-chat-status.ts
```
- [x] **Step 3: Replace the current “online = accepting” avatar/label with separate Online/Offline and Accepting/Paused indicators.** Keep unknown iTime schedule visible as unknown while still displaying independently derived login presence.
- [x] **Step 4: Add Dev controls to the Team overview.** Show other-admin lunch selection, accepting toggle, and today-only OT toggle only to authorized editors; route all writes through Task 4 APIs and show pending/success/error state.
- [x] **Step 5: Add day/month/year/custom-range controls for per-admin and team accepting/paused totals.** Display human-readable durations while retaining exact milliseconds in API payloads.
- [x] **Step 6: Filter cancelled iTime leave items from Calendar; retain pending and other non-cancelled leave statuses.** Keep all three iTime departments visible.
- [x] **Step 7: Re-run the UI behavior script and `npx tsc --noEmit`.**

```bash
cd ChatAdminWeb
node --import tsx scripts/test-team-chat-status.ts
npx tsc --noEmit
```

## Task 7: Documentation and whole-flow verification

**Files:**
- Modify: `docs/schema.md`
- Modify: `ChatAdminWeb/docs/DATA_SCHEMA.md`
- Append the final verified outcome to `getoutofmywaybotkaikrook2.md` and reconcile its exact tail into `docs/waythrough-ledger.md` per root `AGENTS.md` section 8.

- [x] **Step 1: Document new admin fields, business-hour settings, effective session reasons, and report period boundaries in both schema references.**
- [x] **Step 2: Run the complete focused behavior set.**

```bash
cd ChatAdminWeb
node --import tsx scripts/test-itime-schedule.ts
node --import tsx scripts/test-admin-session-presence.ts
node --import tsx scripts/test-chat-accept-periods.ts
node --import tsx scripts/test-team-availability-controls.ts
node --import tsx scripts/test-assignment-availability.ts
node --import tsx scripts/test-team-chat-status.ts
node --import tsx scripts/test-handoff-bot.ts
npx tsc --noEmit
git diff --check
```

- [x] **Step 3: Review the diff against all eleven acceptance scenarios in the spec.** Report any live iTime, database, browser, or deployment checks that could not be performed; do not claim them as verified.
- [x] **Step 4: Append the task closeout to the active log, then update the ledger coverage, line ranges, and integrity SHA at the new EOF.** The log and ledger are ready in the working tree and must be included with the implementation in one eventual commit per root `AGENTS.md`.
- [ ] **Step 5: Before the first commit, present changed files, behavior results, and diff summary to the user and wait for approval.** The current request authorizes implementation, but repo policy requires this separate review before committing. Do not merge, push, or open a PR without the user's later explicit instruction.

## Execution notes

- This plan is ordered native implementation in the current worktree. Tasks 1–3 define the shared decision and accounting owners; Tasks 4–6 consume those owners. Parallel implementation would create unnecessary conflicts in the same services and UI, so use one implementer and a final independent review only if the user authorizes it.
- The plan assumes one production `chatadmin-web` instance, matching the current Compose deployment. If the deployment is scaled to multiple web instances before release, add distributed ownership for the periodic reconciler before enabling it.
- Before editing any Next.js file, read the relevant Next.js 16 guidance under `ChatAdminWeb/node_modules/next/dist/docs/` as required by `ChatAdminWeb/AGENTS.md`.
