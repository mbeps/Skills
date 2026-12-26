---
name: access-control
description: Use when designing or implementing authorization/permissions in any language — role checks scattered across files, ownership rules like "users can only edit their own X", multi-role or multi-tenant requirements, choosing between RBAC and ABAC, or centralising hasPermission/can() logic
---

# Access Control (RBAC + ABAC)

## Overview

Centralise authorization behind one facade function backed by a **declarative rule table**. Never hardcode role checks (`if (user.role === 'admin')`) in components, routes, or handlers.

**Core principles:**
1. **Deny by default** — no matching rule, unauthenticated user, or empty compiled condition means denied (`false` / `1 = 0`).
2. **Single source of truth** — one `permissions/` module defines every rule; UI flags, service-layer guards, field sanitizers, and DB `WHERE` filters all derive from it.
3. **Declarative rules, imperative evaluation** — store rules as plain data (or typed predicates) in one structure; one evaluator reads it.
4. **Permissions are `action:resource` strings** (`"delete:comments"`), never synthetic qualifiers like `"delete:own_comments"` — that's the first sign you've outgrown pure RBAC.
5. **Enforce through a Service Layer** — route API routes, server actions, and background jobs through shared service functions that authenticate, check `can()`, filter reads with compiled predicates, and strip disallowed write fields.
6. **Keep rules in code by default** — store *user assignments* (roles, memberships, invites) in the DB, but keep *policy definitions* in code until B2B/API-key requirements force a dynamic editable matrix.

## Model Selection

Use the **quick verbal test** on stakeholder requirements:
- Names a **job title** ("Payroll clerks can read salaries") → **RBAC** ([rbac.md](rbac.md))
- Adds **"but only if…"** (ownership, status, time, region, device) → **ABAC** ([abac.md](abac.md)) — fits ~95% of apps
- Says **"this specific item is shared with them"** (nested folders, org charts) → **ReBAC** ([references.md](references.md)) — ~1% of apps

```
Need roles only?                          → Flat RBAC        (rbac.md)
Ownership/status/context conditions?      → ABAC             (abac.md)
Need SQL WHERE + field-level filtering?   → Declarative ABAC (abac.md#pattern-b-declarative-permissionbuilder-recommended-for-db-backed-apps)
Roles scoped per org/tenant?              → Multi-tenant     (rbac.md#database-schema-progression--multi-tenancy)
Sharing based on relationships/graphs?    → ReBAC            (references.md)
```

Most mature systems combine three layers: **RBAC** defines the job shape, **ABAC** enforces conditional exceptions, and **ReBAC** manages item-level sharing.

| Symptom | Upgrade to |
|---|---|
| Artificial permissions (`edit:own_comments`) | ABAC predicates / declarative conditions |
| Same role means different things per tenant | Org-scoped roles (`UserOrganisationRoles`) |
| Role count exploding combinatorially | ABAC (NIST calls this "role explosion") |
| Duplicated `WHERE` filters across repositories | Declarative `PermissionBuilder` + query compiler |

## Quick Reference

- **Flat RBAC, multi-tenancy, auth integration, governance**: [rbac.md](rbac.md).
- **ABAC (function map & declarative `PermissionBuilder`), field filtering, DB query compiler, unanimous vs union strategy, RLS**: [abac.md](abac.md).
- **TypeScript reference implementations** (RBAC, ABAC matrix, `PermissionBuilder` + Drizzle `toDrizzleWhere`): [typescript-reference.md](typescript-reference.md) — porting notes for Python, Java, Go, C#, Rust included.
- **Standards, ReBAC (Zanzibar/OpenFGA), libraries, sources**: [references.md](references.md).

## Common Mistakes

| Mistake | Fix |
|---|---|
| `if (user.role === 'admin')` scattered in code | One `hasPermission()` / `can()` facade everywhere (pick one name per codebase) |
| Hardcoded single-role string (`user.role`) | Model `user.roles` as a collection from day one |
| UI checking `user.id === resource.ownerId` | Call `can(user, resource, action, data)` — hardcoded owner checks block admins and delegates |
| Synthetic permissions for ownership (`delete:own_comments`) | Predicate or declarative condition rule on `authorId === user.id` |
| Allow-by-default when a rule is missing | Missing/null rule = deny; empty query-compiler rules return `sql\`false\`` / `1 = 0`, never `undefined` |
| Business logic or inline `AND`/`OR` at call sites | Move conditionals into the central `permissions/` module |
| Duplicating rules inside DB `WHERE` queries | Compile declarative ABAC conditions directly into ORM/SQL filters |
| Scattering field-level edit checks across forms/routes | Attach `fields` allowlists to rules and strip payloads via `pickPermittedFields()` |
| Reading policy attributes from user-editable profile fields | Source attributes from authoritative systems (HR, IdP, MDM) with read-only sync |
| Roles cached in JWT go stale after revocation | Short token TTL + re-check critical permissions server-side |
| Building a DB-backed permission matrix prematurely | Keep policy definitions in code until customers require editable UIs or scoped API keys |
| Rubber-stamped "Approve all" access reviews | Add plain-English descriptions, named owners, and last-used telemetry to reviews |
| RLS `UPDATE` policies missing admin bypass in `WITH CHECK` | Include admin check in both `USING` and `WITH CHECK` |
| Granting admins unconditional `true` on private resources | Use predicates to maintain personal isolation (e.g., private favourites, billing) even for admins |
| Conflating membership with global authority | Evaluate global authority in PDP independently of membership |
| Spoofing ownership (`isOwner = true`) to elevate privileges | Elevate capability flags (`canManage`), never forge attribution (`authorId` / `creatorId`) |
| Ad-hoc permission checks in mutation handlers | Use identical PDP facade in both UI and action/service handlers |

## Optimising for AI-Assisted Development

Centralising rules in one `permissions/` module with a Service Layer and DB query compiler minimises token usage, speeds up edits, lowers error rate, and keeps PR reviews to two checks: the `permissions/` diff and service-layer call sites.

1. **Document the boundary in `AGENTS.md` / project skills**: state the `permissions/` module path, its API (`can`, `pickPermittedFields`, `toQueryFilter`), and forbid direct role checks outside it.
2. **Prompt for the full pattern up front**:
   > *"Implement an ABAC system with a single source of truth in `permissions/`. Use a declarative `PermissionBuilder` storing resource, action, key-value conditions, and optional allowed fields. Expose `can()`, `pickPermittedFields()`, and a query compiler for our ORM/SQL. Route all reads and mutations through a Service Layer and derive UI flags from the same engine."*

## When NOT to hand-roll

Multi-org sharing graphs, per-record inheritance, explicit deny-overrides, or compliance audit trails → use Casbin, Oso, or SpiceDB/OpenFGA instead of hand-rolling (see [references.md](references.md)).
