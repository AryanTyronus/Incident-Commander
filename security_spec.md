# Incident-Commander Firestore Security Specification

## 1. Data Invariants
1. **Default deny**: Every path not explicitly matched is denied for read and write.
2. **Verified identity**: Standard writes require `request.auth != null && request.auth.token.email_verified == true`.
3. **PII isolation**: `users/{userId}` documents (containing email) are readable and writable only by `request.auth.uid == userId`.
4. **Tenant isolation**: All `projects`, `incidents`, `integrations`, and `usage` live under `/orgs/{orgId}` and verify active membership via `exists(/databases/$(database)/documents/orgs/$(orgId)/members/$(request.auth.uid))`.
5. **No self-assigned privilege escalation**: Existing members cannot escalate their own `role`. Only `OWNER` or `ADMIN` can update roles or org settings.
6. **Immutability**: `ownerId`, `orgId`, `createdBy`, and `createdAt` cannot change after creation.
7. **Temporal integrity**: `createdAt == request.time` on create; `updatedAt == request.time` on create/update.
8. **ID & size bounds**: All single-document path IDs match `^[a-zA-Z0-9_\-]+$` and are `<= 128` chars. Every string field enforces `.size()` limits.
9. **No client-side secrets**: Integration credentials, webhook HMAC secrets, and API key hashes stay strictly server-side (encrypted at rest with AES-256-GCM in PostgreSQL when configured) and are never stored in Firestore documents.
10. **Billing and quota integrity**: Clients cannot escalate `plan` (must remain `'FREE'` on create and immutable on update) and `usage/{period}` documents are strictly read-only for clients.
11. **No hardcoded admin bypass**: No hardcoded email addresses or platform-admin bypasses exist in `firestore.rules`; `ADMIN` cannot modify or delete `OWNER` records.
12. **Honest integration statuses & incident lifecycle**: `CLOSED` incident status and `NOT_CONFIGURED` / `VERIFICATION_REQUIRED` integration statuses are enforced in schema rules.

## 2. Adversarial "Dirty Dozen" Payloads (All Must Be Denied)
1. Unauthenticated read on `/orgs/org-1/incidents/inc-1` -> `PERMISSION_DENIED`
2. Unverified email user writing to `/orgs/org-1/incidents/inc-1` -> `PERMISSION_DENIED`
3. User A reading User B's profile `/users/user-b` -> `PERMISSION_DENIED`
4. Cross-tenant read: Member of `org-a` reading `/orgs/org-b/incidents/inc-1` -> `PERMISSION_DENIED`
5. Self-privilege escalation: `VIEWER` updating own `/orgs/org-1/members/{uid}` to `role: "OWNER"` -> `PERMISSION_DENIED`
6. Shadow field injection: Creating `/orgs/org-1/incidents/inc-1` with extra field `isApproved: true` -> `PERMISSION_DENIED`
7. Identity spoofing: Creating `/orgs/org-1/incidents/inc-1` with `createdBy: "someone-else"` -> `PERMISSION_DENIED`
8. Timestamp forgery: Creating `/orgs/org-1/incidents/inc-1` with backdated `createdAt` != `request.time` -> `PERMISSION_DENIED`
9. ID poisoning: Creating `/orgs/org-1/incidents/<200-char-invalid-id>` -> `PERMISSION_DENIED`
10. Invalid severity enum: Creating incident with `severity: "SEV99"` -> `PERMISSION_DENIED`
11. Viewer mutating incident: `VIEWER` calling update on `/orgs/org-1/incidents/inc-1` -> `PERMISSION_DENIED`
12. Owner immutability & plan escalation: Changing `ownerId`, `orgId`, or `plan` (or writing `usage/{period}`) from a client -> `PERMISSION_DENIED`

> **Verification note:** Static contract assertions live in `firestore.rules.test.ts` and syntax validation passes via `npx eslint firestore.rules`. Live Firebase Emulator execution requires a local Java JRE (`java`) which is not installed in the sandbox environment.
