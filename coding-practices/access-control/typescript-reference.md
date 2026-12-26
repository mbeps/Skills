# TypeScript Reference Implementations

Three canonical implementations, from simple to full. Porting notes for other languages at the bottom.

## 1. Flat RBAC (`auth-rbac.ts`)

```ts
export type User = { roles: Role[]; id: string }

type Role = keyof typeof ROLES
type Permission = (typeof ROLES)[Role][number]

const ROLES = {
  admin: [
    "view:comments",
    "create:comments",
    "update:comments",
    "delete:comments",
  ],
  moderator: ["view:comments", "create:comments", "delete:comments"],
  user: ["view:comments", "create:comments"],
} as const

export function hasPermission(user: User, permission: Permission) {
  return user.roles.some(role =>
    (ROLES[role] as readonly Permission[]).includes(permission)
  )
}
```

Design notes:
- `type Role = keyof typeof ROLES` — roles derived from the data; adding a role extends the union automatically.
- `as const` makes permissions literal types → invalid permission strings fail at **compile time**.
- Multi-role via `.some()` (union semantics); deny-by-default on no match.

## 2. ABAC Matrix (`auth-abac.ts`)

```ts
type PermissionCheck<Key extends keyof Permissions> =
  | boolean
  | ((user: User, data: Permissions[Key]["dataType"]) => boolean)

type RolesWithPermissions = {
  [R in Role]: Partial<{
    [Key in keyof Permissions]: Partial<{
      [Action in Permissions[Key]["action"]]: PermissionCheck<Key>
    }>
  }>
}

type Permissions = {
  comments:  { dataType: Comment;  action: "view" | "create" | "update" }
  todos:     { dataType: Todo;     action: "view" | "create" | "update" | "delete" }
  playlists: { dataType: Playlist; action: "view" | "create" | "update" | "delete" }
}

const ROLES = {
  admin: {
    comments: { view: true, create: true, update: true },
    todos:    { view: true, create: true, update: true, delete: true },
    playlists: {
      // Admin can manage shared playlists, but personal playlists remain private
      view:   (user, pl) => !pl.isPersonal || pl.userId === user.id,
      create: true,
      update: (user, pl) => !pl.isPersonal || pl.userId === user.id,
      delete: (_user, pl) => !pl.isPersonal,
    },
  },
  moderator: {
    comments: { view: true, create: true, update: true },
    todos: {
      view: true, create: true, update: true,
      delete: (user, todo) => todo.completed,
    },
  },
  user: {
    comments: {
      view:   (user, comment) => !user.blockedBy.includes(comment.authorId),
      create: true,
      update: (user, comment) => comment.authorId === user.id,
    },
    playlists: {
      view:   (user, pl) => pl.userId === user.id,
      create: true,
      update: (user, pl) => pl.userId === user.id,
      delete: (user, pl) => !pl.isPersonal && pl.userId === user.id,
    },
  },
} as const satisfies RolesWithPermissions

export function hasPermission<Resource extends keyof Permissions>(
  user: User,
  resource: Resource,
  action: Permissions[Resource]["action"],
  data?: Permissions[Resource]["dataType"]
) {
  return user.roles.some(role => {
    const permission = (ROLES as RolesWithPermissions)[role]?.[resource]?.[action]
    if (permission == null) return false          // deny by default

    if (typeof permission === "boolean") return permission
    return data != null && permission(user, data) // no data → deny (safe default)
  })
}
```

Design notes:
- `Partial<>` everywhere: roles declare only grants; absence = denial.
- `satisfies` keeps literal inference while validating the matrix shape.
- Optional `data`: without it you answer "can they ever do X?" (UI gating); with it, "can they do X to this record?" Predicates deny when data is missing.
- Personal resources (like `playlists.isPersonal`) retain isolation even for admins to avoid returning multi-user records in single-entity queries.

## 3. Declarative `PermissionBuilder` + Drizzle Query Compiler

Use this when you need **in-memory checks, field-level sanitization, and automatic SQL `WHERE` compilation** from one rule store:

```ts
import { and, eq, isNull, or, sql, type SQL } from "drizzle-orm"
import type { PgTableWithColumns } from "drizzle-orm/pg-core"
import { DocumentTable, ProjectTable } from "@/drizzle/schema"

type PermissionRule<D extends Record<string, unknown>, F extends string = string> = {
  action: string
  condition: Partial<D> | null // null = unrestricted
  fields: readonly F[] | null  // null = all fields allowed
}

type ResourceMap = {
  project:  { data: typeof ProjectTable.$inferSelect;  action: "read" | "create" | "update" | "delete" }
  document: { data: typeof DocumentTable.$inferSelect; action: "read" | "create" | "update" | "delete" }
}

const TABLES: Record<keyof ResourceMap, PgTableWithColumns<any>> = {
  project: ProjectTable,
  document: DocumentTable,
}

function matchesCondition(
  condition: Record<string, unknown> | null,
  data?: Record<string, unknown>
): boolean {
  if (condition == null || data == null) return true
  return Object.entries(condition).every(([key, value]) => data[key] === value)
}

export class PermissionBuilder {
  private rules: { [K in keyof ResourceMap]: PermissionRule<ResourceMap[K]["data"]>[] } = {
    project: [],
    document: [],
  }

  allow<Res extends keyof ResourceMap>(
    resource: Res,
    action: ResourceMap[Res]["action"],
    condition: Partial<ResourceMap[Res]["data"]> | null = null,
    fields: readonly (keyof ResourceMap[Res]["data"] & string)[] | null = null
  ) {
    this.rules[resource].push({ action, condition, fields })
    return this
  }

  build() {
    const rules = this.rules

    return {
      can<Res extends keyof ResourceMap>(
        resource: Res,
        action: ResourceMap[Res]["action"],
        data?: ResourceMap[Res]["data"],
        field?: keyof ResourceMap[Res]["data"] & string
      ): boolean {
        return rules[resource].some(rule => {
          if (rule.action !== action) return false
          if (!matchesCondition(rule.condition, data)) return false
          return rule.fields == null || field == null || rule.fields.includes(field)
        })
      },

      pickPermittedFields<Res extends keyof ResourceMap>(
        resource: Res,
        action: ResourceMap[Res]["action"],
        newData: Partial<ResourceMap[Res]["data"]>,
        existingData?: ResourceMap[Res]["data"]
      ): Partial<ResourceMap[Res]["data"]> {
        const matching = rules[resource].filter(
          rule => rule.action === action && matchesCondition(rule.condition, existingData)
        )
        if (matching.length === 0) return {}
        if (matching.some(rule => rule.fields == null)) return newData

        const allowed = new Set(matching.flatMap(rule => rule.fields ?? []))
        const sanitized: Record<string, unknown> = {}
        for (const key of allowed) {
          if (key in newData) sanitized[key] = newData[key as keyof typeof newData]
        }
        return sanitized as Partial<ResourceMap[Res]["data"]>
      },

      toDrizzleWhere<Res extends keyof ResourceMap>(
        resource: Res,
        action: ResourceMap[Res]["action"]
      ): SQL | undefined {
        const conditions = rules[resource]
          .filter(rule => rule.action === action)
          .map(rule => rule.condition)

        if (conditions.some(cond => cond == null)) return undefined
        if (conditions.length === 0) return sql`false` // deny by default

        const table = TABLES[resource]
        return or(
          ...conditions.map(cond =>
            and(
              ...Object.entries(cond!).map(([key, value]) =>
                value === null ? isNull(table[key]) : eq(table[key], value)
              )
            )
          )
        )
      },
    }
  }
}
```

Service-layer usage:

```ts
export async function getProjectDocumentsService(projectId: string) {
  const permissions = await getUserPermissions() // memoized per request
  if (!permissions.can("document", "read")) return []
  return getProjectDocuments(projectId, permissions.toDrizzleWhere("document", "read"))
}
```

## 4. UI Component Consumption Pattern

In React / Next.js components, avoid raw `user.id === data.authorId` checks. Check capabilities instead:

```tsx
export function CommentItem({ comment }: { comment: Comment }) {
  const { user } = useUser()

  const canUpdate = hasPermission(user, "comments", "update", comment)

  return (
    <div>
      <p>{comment.text}</p>
      {canUpdate && <button onClick={handleEdit}>Edit</button>}
    </div>
  )
}
```

## 5. Config-Driven Roles & Bundler Pitfalls

When managing administrative roles via environment variables (e.g. `ADMIN_USER_IDS`):

1. **Identifier Normalization**:
   Environment strings may have surrounding quotes (`"..."`, `'...'`), extra whitespace, or mixed casing. Parse into a lookup set with normalization:
   ```ts
   export function parseAdminUserIds(raw: string): ReadonlySet<string> {
     return new Set(
       raw
         .split(",")
         .map(s => s.trim().replace(/^['"]|['"]$/g, "").toLowerCase())
         .filter(Boolean)
     )
   }
   ```
2. **Dual-Tier Hydration (Client Env vs Live DB / RPC)**:
   Frameworks like Next.js inline public env vars (`NEXT_PUBLIC_*`) at build or dev-server startup. If server environment variables are updated without rebuilding the client bundle, static client checks fail while server RLS passes.
   **Solution**: Hydrate client user context by combining static env checks with a runtime call (e.g. `supabase.rpc("is_admin")` or session JWT claim) to augment `user.isAdmin`.

## Porting to Other Languages

Both patterns are language-agnostic:
- **Policy function map**: nested map `role → resource → action` of booleans-or-predicates plus one evaluator.
- **Declarative `PermissionBuilder`**: list of `{ action, condition, fields }` rules compiled to your ORM's `WHERE` builder (see the ORM table in [abac.md](abac.md#declarative-predicate-compiler-db-query-integration)).

- **Python**: `dict[str, dict[str, dict[str, bool | Callable[[User, Any], bool]]]]`; use `Enum` + `TypedDict`/`dataclass` for mypy safety.
- **Java / C#**: `Map<Role, Map<Resource, Map<Action, BiPredicate<User, T>>>>` or typed per-resource policies / sealed `Rule` types.
- **Go**: generic `type Rule[T any] func(User, T) bool` inside typed per-role structs, or `map[Role]map[string]map[string]func(User, any) bool`.
- **Rust**: exhaustive `match (role, action)` on enums so new roles or actions fail at compile time.
- **Any language**: keep deny-by-default (`sql\`false\`` / `1 = 0` for empty compiled conditions), validate raw SQL column names against an allowlist, and distinguish coarse (`data == null`) checks from record-specific checks.
