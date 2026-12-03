# iTime availability and chat duration design

Date: 2026-12-03
Status: Approved; implementation and focused offline verification complete
Repository: ChatBotProductMS / ChatAdminWeb

## Purpose

Use iTime attendance data to show team availability and control chat assignment while preserving manual handling for Sell and Technical staff. Let Dev staff manage another admin's lunch and chat state with an audit trail. Report how long each admin and the team were effectively accepting or pausing chats by day, month, year, or a selected date range.

## Roles and assignment rules

- iTime schedule data remains visible in Calendar for Customer Service, Sale Support, and Technical Service.
- `dev` is a system role with management permissions; Dev accounts are not automatic chat recipients.
- Match an iTime person to a local admin by company username (`@itsr.co.th`) first, then by email, following the current iTime join rule.
- Only an active Customer Service admin who is effectively accepting chats can enter automatic Round Robin.
- Sale Support and Technical Service admins do not enter the automatic pool. They can receive work through a manual transfer or by claiming an unassigned conversation themselves.
- The manual recipient/claim flow must remain independent of the automatic Round Robin candidate pool.
- Whether a Customer Service admin is available for the bot's handoff check is calculated from Customer Service only. Available staff from Sell or Technical do not count as a Customer Service recipient.

An iTime person without a linked local admin must still appear in Calendar. The current SSO callback already creates a local account on first allowed `@itsr.co.th` login, marks it inactive, and waits for Superadmin approval. Keep that activation gate; do not grant assignment eligibility from iTime data alone. Once the account is active, match it to iTime by company username/email and include it in the appropriate team state.

## Online presence and accepting chats are separate states

- `online` is derived from the existing SSO `sessions` collection. An admin is online when at least one login session has `revoked !== true` and `expires_at` later than now. Explicit logout revokes that session; a browser closed without logout remains online until the session expires.
- The current SSO token and cookie lifetime is `ADMIN_SESSION_TIMEOUT_HOURS`, default 8 hours. Presence uses the session's actual `expires_at`; a new login creates a new session and extends online presence to that session's expiry. `last_activity_at` does not extend the login deadline.
- If an admin has multiple sessions, they remain online while any one session is still active. Logging out of one device does not mark them offline if another valid session remains.
- `accepting_chats` is calculated independently from online presence using work intervals, leave, lunch, OT opt-in, and manual pause. A person can be online but not accepting chats, such as during lunch or leave. A person whose login session has expired is offline even if the schedule would otherwise allow chat acceptance.
- The Team view must show Online/Offline and Accepting/Paused as separate indicators. Do not derive the online dot or label from `current_state === "accepting"`.
- Automatic Customer Service assignment requires both a valid online session and effective chat acceptance, plus the Customer Service department and existing assignment-pool rules.

## Availability inputs and precedence

All calculations use `Asia/Bangkok`.

1. A non-cancelled iTime leave item forces effective chat acceptance to `false` during its returned start/end interval, including leave items awaiting approval.
2. A manual pause set by the admin or Dev forces acceptance to `false` through the next Bangkok midnight. The next day is recalculated from iTime and that day's manual settings.
3. During an iTime regular working interval, an admin is accepting unless the interval is covered by leave, their lunch break, the configured break before OT, or a manual pause.
4. iTime OT intervals are closed by default. An admin must explicitly opt in for OT on that date; Dev may set the same state for another admin. OT acceptance applies only inside an iTime OT interval and after the configured gap.
5. If there is no leave record and no manual pause, do not infer absence. The admin remains eligible during their scheduled regular working interval.
6. At the end of a partial-day leave, recalculate immediately. If the admin is scheduled to work, they become eligible unless they have manually paused or the interval is otherwise excluded.
7. If iTime is unavailable or stale, do not infer leave. Show schedule status as unknown and retain the existing manual-accept fallback, while still requiring a valid login session for automatic assignment.

A manual reopen restores acceptance only during a regular iTime working interval and cannot bypass leave or the OT gap. OT still requires its separate same-day opt-in; opening chats during regular work does not opt the admin into OT.

The proposed `false` leave state is the effective value returned by status APIs and used by assignment. It does not overwrite the separate manual setting: this keeps a half-day leave from leaving the manual profile flag stuck at `false` after the leave ends.

## Time configuration

- Configurable default business hours, initially 09:00–18:00 Bangkok.
- Configurable integer OT gap in minutes, initially 30. For example, regular close at 18:00 and a 40-minute gap means no chat acceptance from 18:00 through 18:40, even when an OT window exists.
- The business-hours values are used for the no-CS customer message and as system defaults. Individual scheduled working intervals continue to come from iTime.
- Individual lunch remains selectable as 12:00–13:00 or 13:00–14:00.
- Admins can set their own lunch and OT opt-in. Dev can change another admin's lunch, chat pause/resume state, and OT opt-in.

## Dev controls and audit

Add controls to the team overview for Dev to set another admin's lunch and chat state. Every successful change records actor ID/role, target admin ID, field, old value, new value, timestamp, and request ID where available. Existing admin self-toggle history remains recorded. The server enforces authorization; hiding a control in the UI is not sufficient.

## Automatic handoff when no CS admin is available

- If at least one Customer Service admin is effectively accepting, retain the existing handoff behavior.
- If none is available, keep the conversation in `handoff`/pending assignment in `/backlog` and use the configured unavailable message.
- Outside configured business hours, the message states the current hours and says the team will contact the customer during business hours. During business hours when every CS admin is unavailable, it says no CS admin is currently available instead of claiming the office is closed.
- Keep the existing reviewer approval step for the unavailable handoff message unless the user changes that rule.

## Acceptance duration and reports

The report measures effective accepting/paused periods used by the assignment system, including automatic schedule transitions, leave, lunch, OT opt-in, and manual changes. Each session has a start/end timestamp and a reason/source; user or Dev actions also carry actor and target audit data. Manual action timestamps are recorded immediately. iTime changes are reconciled server-side on a five-minute refresh, using the leave/work interval timestamps returned by iTime where available.

Reports provide per-admin totals and a team total for:

- one Bangkok calendar day;
- one calendar month;
- one calendar year;
- an optional selected date range, so two daily totals can be combined.

Durations are clipped to the selected period boundaries and summed from persisted sessions. Open sessions accrue through the report's `as_of` time. Bangkok day/month/year boundaries are explicit and independent of the host machine timezone. A session that crosses midnight contributes only its overlap to each day; monthly, yearly, and selected-range totals add those pieces without losing or duplicating time. For example, 5 minutes on one day plus 20 hours on the next reports 20 hours 5 minutes for the two-day range.

The existing `chat_accept_sessions` collection is the session source. Its current daily query only includes sessions whose `started_at` is after the host-local start of day, so it can omit sessions crossing midnight. The current Team view exposes daily totals only; the report API and controls need period selection. The implementation must also ensure automatic state transitions update sessions, rather than measuring only manual button clicks.

## Data and service boundaries

- iTime remains the source for individual work intervals, OT, and leave.
- System config owns default business hours and OT gap.
- Admin profile owns lunch, manual pause expiry, and per-date OT opt-in.
- One server-side availability function is the decision owner for Team status, automatic assignment, handoff availability, and session reconciliation.
- `chat_accept_sessions` stores effective-state intervals; `admin_logs` stores who initiated manual/Dev changes and why a system transition occurred.
- A reliable server-side reconciliation trigger is required. It must not depend on a Calendar or Team browser tab staying open.

## Alternatives considered

1. **Recommended: central effective state plus persisted sessions.** All consumers use the same availability decision. Manual intent remains separate from schedule-derived state; session reports reflect the state that actually controls assignment.
2. **Write schedule-derived `is_accepting_chats` to the admin profile on a timer.** This looks simple in the UI, but mixes calendar state with manual intent and risks restoring or closing the wrong state after a leave or manual action.
3. **Aggregate only manual toggle events.** This matches button activity but does not measure the effective state used by assignment when work hours, leave, lunch, or OT change automatically.

## Acceptance scenarios

1. A CS admin is in Round Robin during a regular iTime working interval and is removed during a non-cancelled leave item, including a pending item.
2. A cancelled leave item does not close chat acceptance.
3. A morning half-day leave closes the admin in the morning and allows scheduled work to resume after the leave interval, unless the admin or Dev has paused them.
4. No leave record does not close an otherwise scheduled admin; a manual pause does.
5. With a 40-minute OT gap, the admin cannot receive work before the gap ends. Afterward, an iTime OT interval still requires explicit OT opt-in.
6. Sale Support and Technical admins never enter automatic Round Robin, but remain available through manual transfer or self-claim.
7. If all CS admins are unavailable, available Sell/Technical staff do not suppress the pending backlog and unavailable-CS message.
8. Dev can change another admin's lunch, manual chat state, or OT opt-in, and the audit identifies both actor and target.
9. Daily, monthly, yearly, and selected-range totals use Bangkok boundaries, include ongoing sessions through `as_of`, and correctly total 5 minutes plus 20 hours as 20 hours 5 minutes.
10. A valid SSO session means online through its expiry; an expired or revoked session is offline. With multiple sessions, revoking one leaves online true while another valid session remains.
11. Online and accepting can differ in either direction; an offline or non-accepting CS admin is excluded from automatic handoff candidates.

## Review assumptions

- Duration totals mean effective accepting/paused time, not only the time between manual button clicks.
- Online is login-session presence independent of the work schedule; actual chat assignment requires both online and accepting.
- When multiple sessions exist, online remains true while any non-revoked session is unexpired.
- Online can remain true outside the scheduled work window until logout or session expiry; schedule and accepting status still show separately.
- The existing five-minute iTime refresh cadence is retained for discovering new leave changes; manual action logs remain immediate.
- The configurable 09:00–18:00 values define system business hours and customer-message wording. Individual work windows remain sourced from iTime.
- Unavailable handoff messages remain reviewer-gated.
- Unmatched iTime people are shown in Calendar. Local accounts continue to be provisioned through the existing allowed-domain SSO flow and remain inactive until Superadmin approval.

Implementation is present on the current feature branch and remains uncommitted pending final review. Focused behavior scripts and TypeScript checks pass; live MongoDB/iTime/API/browser behavior has not been verified. Effective duration history begins when recording starts and is not reconstructed for earlier periods. The existing SSO flow for unmatched iTime people remains unchanged; new accounts remain inactive until Superadmin approval.
