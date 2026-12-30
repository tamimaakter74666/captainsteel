# Firestore Security Specification

## 1. Data Invariants
1. **Verified Identity**: Every authenticated read/write requires `request.auth != null && request.auth.token.email_verified == true`.
2. **Owner Admin Bootstrap**: `arafathislam279@gmail.com` (with `email_verified == true`) is always recognized as `admin` and cannot be demoted.
3. **No Self-Assigned Roles**: On `/users/{userId}` create, a non-owner user may only assign `role == 'viewer'`, unless a matching `/roleInvites/{inviteId}` document explicitly grants that exact role (for their verified lowercase email).
4. **PII Isolation**: `/users/{userId}` and `/roleInvites/{inviteId}` contain email addresses and cannot be read or listed by other non-admin users. Production records (`/rollingShifts`, `/steelHeats`) omit `createdByEmail`.
5. **Role-Gated Production Writes**:
   - `/rollingShifts`: create/update/delete restricted to `admin` or `rolling_operator`.
   - `/steelHeats`: create/update/delete restricted to `admin` or `steel_operator`.
6. **Immutable Ownership & Timestamps**: `uid`, `email`, `createdByUid`, and `createdAt` cannot change after creation; `createdAt` / `updatedAt` must equal `request.time`.
7. **Strict Key & Size Bounds**: Every document enforces `hasAll` + `hasOnly` on create, `affectedKeys().hasOnly(...)` on update, `isValidId()` on doc IDs, `.size()` bounds on all strings/arrays (`hourlyLogs <= 96`, `faultLogs <= 40`).

## 2. Dirty Dozen Adversarial Payloads
1. **Self-Privilege Escalation (User Create)**: Viewer creates `/users/{uid}` with `role: "admin"`.
2. **Role Tampering (User Update)**: Viewer updates own `/users/{uid}` with `role: "rolling_operator"`.
3. **Owner Demotion (Admin Update)**: Admin updates owner's `/users/{ownerUid}` with `role: "viewer"`.
4. **Email Spoofing**: Attacker with `email: "arafathislam279@gmail.com"` and `email_verified: false` reads `/users`.
5. **PII Scraping (Users List)**: Non-admin runs `list` on `/users`.
6. **Invite Tampering**: Non-admin creates `/roleInvites/inv_1` granting themselves `admin`.
7. **Shadow Field Injection**: `rolling_operator` creates a `/rollingShifts/s1` doc with extra field `isApproved: true`.
8. **Cross-Mill Unauthorized Write**: `rolling_operator` attempts to create or delete a `/steelHeats/h1` doc.
9. **Identity Spoofing on Record**: `steel_operator` creates `/steelHeats/h1` with `createdByUid: "another-user-uid"`.
10. **ID Poisoning**: Attacker creates `/steelHeats/${"a".repeat(200)}` or `/steelHeats/bad$id`.
11. **Array Flood (DoW)**: `rolling_operator` creates `/rollingShifts/s1` with `hourlyLogs` of length `97` or `faultLogs` of length `41`.
12. **Timestamp Forgery & Value Poisoning**: Operator sets `createdAt` to a client-supplied past date or updates `productSize` to a `number` / 100-char string.
