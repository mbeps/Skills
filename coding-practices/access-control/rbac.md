# RBAC Reference

Role-Based Access Control: users → roles → permissions. Formalized by Ferraiolo & Kuhn (1992), standardized as ANSI INCITS 359-2004.

## NIST Levels

1. **Core RBAC** — many-to-many user↔role and role↔permission mappings. The baseline everyone should start with.
2. **Hierarchical RBAC** — role inheritance (admin subsumes moderator). Implement as explicit permission merging, or flatten permissions at definition time — implicit hierarchies are a common bug source.
3. **Constrained RBAC** — adds **separation of duties**: mutually exclusive roles (e.g., nobody can both create and approve an expense). Enforce at role-assignment time.

## Core Pattern

Permission format: `action:resource` strings. Roles map to permission arrays. One evaluator:

```ts
const ROLES = {
  admin:     ["view:comments", "create:comments", "update:comments", "delete:comments"],
  moderator: ["view:comments", "create:comments", "delete:comments"],
  user:      ["view:comments", "create:comments"],
} as const

function hasPermission(user: User, permission: Permission): boolean {
  return user.roles.some(role => ROLES[role].includes(permission))
}
```

Full typed version in [typescript-reference.md](typescript-reference.md).

Key properties:
- **Multi-role from day one**: store `user.roles` as a collection even if users currently hold one role — retrofitting multi-role later forces refactors across schemas, tokens, and evaluators. Union semantics grant access if *any* role has the permission.
- **Valid actions per resource**: define only supported actions per resource (e.g., omit `delete:comments` if comments cannot be deleted).
- **Deny by default**: no match → `false`.
- **Single source of truth**: adding/changing what a role can do = edit one table.

## Integrating with Authentication

1. **Assign a default lowest-privilege role** (e.g., `roles: ["user"]`) via signup hook/webhook on account creation.
2. **Keep tokens lightweight**: embed `id`, `roles`, and `orgId` in signed JWT/session claims, applying a safe fallback (`["user"]`) when absent.
3. **Reject unauthenticated requests early**: verify user ID and session claims before constructing the subject object.
4. **Hydrate dynamic ABAC attributes on demand**: load mutable facts (`blockedBy`, memberships, ownership records) from the DB or authoritative store before calling `hasPermission`.

## Database Schema Progression & Multi-Tenancy

When user assignments or roles move into a relational database:

| Stage | Core Tables | Join Tables | Purpose |
|---|---|---|---|
| **1. Multi-Role Users** | `Users`, `Roles` | `UserRoles (user_id, role_id)` | Users hold multiple roles |
| **2. Database RBAC** | `Users`, `Roles`, `Permissions` | `UserRoles`, `RolePermissions (role_id, permission_id)` | Modify role definitions without redeploys |
| **3. Multi-Tenant Orgs** | + `Organisations` | `UserOrganisationRoles (user_id, org_id, role_id)` | Scoped roles (`admin` in Org A, `user` in Org B) |
| **4. Resource-Level Sharing** | + `Resource` | `UserResourceRoles (user_id, resource_id, role_id)` | Per-item roles (`owner`, `editor`, `viewer`) |

Avoid duplicating per-resource join tables across many shareable types (`UserBlogRoles`, `UserFileRoles`, `UserFolderRoles`…); prefer ABAC rules or a dedicated ReBAC engine once sharing spans multiple entities.

### Multi-Tenancy Check

Roles scoped per organization: a user can be `admin` in Org A and `user` in Org B.

```ts
// Extends the Core Pattern User with org memberships:
type Membership = { orgId: string; roles: Role[] }
type User = { id: string; roles: Role[]; memberships: Membership[] }

function hasPermissionInOrg(user: User, orgId: string, permission: Permission) {
  const membership = user.memberships.find(m => m.orgId === orgId)
  return membership?.roles.some(role => ROLES[role].includes(permission)) ?? false
}
```

Always pass the org explicitly (from the request/URL), never from client input alone.

## Storage Options: Assignments vs Rules

Separate **user assignments** (which role or invite a user has — always stored in your DB) from **permission rules** (what each role/attribute allows):

| Rule Storage | Best For | Trade-offs |
|---|---|---|
| **In-code constants** *(default)* | Static rules changing with code releases | Type-safe, zero DB latency, Git-reviewed, ideal for AI; requires redeploy to change |
| **Config files (JSON/YAML/env)** | Ops-managed rules, global admin IDs (sync to DB vault for RLS parity) | Changes without redeploy; loses compile-time safety unless schema-validated |
| **Database tables** | B2B SaaS tenant-editable permission matrices or granular API key scopes | Complex SQL joins, extra latency, high maintenance overhead — delay until explicitly required |
| **JWT/session claims** | Caching user's assigned roles per request | Avoids DB hit — but goes stale until refresh; keep TTL short and re-check critical actions server-side |

## Governance & Access Reviews

Access degrades without review (PCI DSS mandates reviewing accounts at least every 6 months). To prevent "Approve all" rubber-stamping and enforce **least privilege**:
- Give every role a **plain-English description** and a **named owner** (never cryptic codes like `FIN-APP-RW07` alone).
- Surface **last-used telemetry** in reviews and default inactive entitlements (e.g., 30+ days unused) to revoke.
- **Review role definitions**, not just user memberships.
- **Let live attributes handle routine revocation** (e.g., HR department change) so periodic reviews are a safety net, not the sole defense.

## Testing

Because rules live in one pure module, write unit tests directly against `hasPermission` for every role, action, multi-role combination, and edge case without spinning up a UI or database.

## Limits

RBAC cannot express conditions ("only *their own* drafts", office hours, device trust). Forcing it produces synthetic permissions (`delete:own_comments`) that multiply combinatorially — **role explosion** (Elliott & Knight 2010) — and encourages **privilege creep** when staff change departments. That's the signal to move to [ABAC](abac.md).
