# References & Further Reading

## Standards & Formal Models

- **NIST RBAC project** (Ferraiolo & Kuhn 1992; ANSI INCITS 359-2004/2012): https://csrc.nist.gov/projects/role-based-access-control
- **NIST SP 800-162** — Guide to ABAC: https://csrc.nist.gov/pubs/sp/800/162/final
- Kuhn, Coyne & Weil (2010), *Adding Attributes to Role-Based Access Control* — the canonical hybrid RBAC+ABAC argument: https://www.computer.org/csdl/magazine/co/2010/02/mco2010020048/13rdux1YptA
- **RBAC (Wikipedia)** — core/hierarchical/constrained levels, role explosion: https://en.wikipedia.org/wiki/Role-based_access_control
- **ABAC (Wikipedia)** — S/A/R/E attributes, XACML PEP/PDP/PIP: https://en.wikipedia.org/wiki/Attribute-based_access_control
- **XACML** (OASIS policy language): https://en.wikipedia.org/wiki/XACML
- **NGAC** (NIST Next Generation Access Control): https://csrc.nist.gov/projects/next-generation-access-control
- **PostgreSQL Row Level Security (RLS)** — defense-in-depth and InitPlan evaluation: https://www.postgresql.org/docs/current/ddl-rowsecurity.html

## ReBAC

ReBAC resolves access by traversing `(subject, relation, object)` tuples across hierarchies (e.g., `user:sam -> member -> group:finance -> viewer -> folder:q4 -> parent -> doc:budget`). Use only when cascading relationship graphs drive most of your domain (~1% of apps).

- **ReBAC (Wikipedia)** — relationship-based access control: https://en.wikipedia.org/wiki/Relationship-based_access_control
- **Google Zanzibar paper** (*Zanzibar: Google's Consistent, Global Authorization System*, 2019): https://research.google/pubs/zanzibar-googles-consistent-global-authorization-system/
- **OpenFGA** — open-source Zanzibar-inspired engine: https://openfga.dev/

## Libraries (when not to hand-roll)

| Library                                                           | Model                                                        | Fit                                   |
| ----------------------------------------------------------------- | ------------------------------------------------------------ | ------------------------------------- |
| [Casbin](https://casbin.org/)                                     | PERM metamodel: ACL, RBAC (with domains), ABAC in one engine | Multi-model, config-driven            |
| [Oso](https://www.osohq.com/)                                     | Policy-as-code embedded in app                               | Logic-heavy rules in host language    |
| [OpenFGA](https://openfga.dev/) / [SpiceDB](https://spicedb.com/) | ReBAC (Zanzibar)                                             | Relationship graphs, sharing at scale |
| [CASL](https://casl.js.org/)                                      | JS attribute/role rules                                      | Frontend+backend TS apps              |

## Video Sources

- Web Dev Simplified, *How To Design The Perfect Auth System In The Age of AI*: https://www.youtube.com/watch?v=FbXPaIcpvww — declarative `PermissionBuilder`, field-level filtering, `toDrizzleWhere` DB integration, storage trade-offs, and AI-assisted development workflow.
- Web Dev Simplified, *How To Handle Permissions Like A Senior Dev*: https://youtu.be/5GG-VUvruzE — evolution from naive checks → RBAC → multi-tenant/resource-level → ABAC.
- *RBAC vs ABAC, Explained in Plain English*: https://www.youtube.com/watch?v=P8oPolvcwmo — verbal selection test, hybrid 3-layer pattern, unanimous policy evaluation, privilege creep prevention, and access review governance.

## Compliance Pointers

RBAC controls map to: NIST SP 800-53 AC-3(7), PCI DSS Requirement 7 (including 6-month access reviews), HIPAA access controls, CIS Control 6.
