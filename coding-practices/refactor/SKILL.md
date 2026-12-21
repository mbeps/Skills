---
name: refactor
description: Use when restructuring, simplifying, or cleaning up existing code without altering external behavior — breaking down complex functions, resolving circular dependencies, removing dead code, eliminating duplication, or addressing code smells.
---

# Systematic Code Refactoring

## Overview
Refactoring improves internal structure, readability, and maintainability without altering observable runtime behavior. It is an iterative, test-backed engineering discipline—never a rewrite from scratch.

## When to Use & When NOT to Use
- **Apply When**: High cognitive complexity (>15), circular dependencies, duplicated logic, dead exports/models, monolithic classes, telescoping parameters, primitive obsession, or resource leaks.
- **Do NOT Apply When**: Fixing bugs (use test-first bugfix), adding features (separate PR), untested legacy code (write characterization tests first), or dormant stable code with zero churn.

---

## Refactoring Process Flowchart

```mermaid
flowchart TD
  Start([Need to Refactor]) --> PreTest{Tests exist & pass?}
  PreTest -->|No| WriteTests[Write characterization tests first]
  WriteTests --> PreTest
  PreTest -->|Yes| Baseline[Step 0: Run test suite & record baseline]
  Baseline --> Measure[Measure: Churn, complexity, cycles, dead code]
  Measure --> Step[Make ONE small, isolated structural edit]
  Step --> Verify{Target test passes & zero regressions?}
  Verify -->|No| Revert[Revert change and diagnose]
  Revert --> Step
  Verify -->|Yes| Commit[Commit atomic green checkpoint]
  Commit --> More{More refactoring needed?}
  More -->|Yes| Step
  More -->|No| FullSuite[Run full test suite, linter, typecheck, build]
  FinalCheck{All green?}
  FullSuite --> FinalCheck
  FinalCheck -->|No| Revert
  FinalCheck -->|Yes| Done([Refactoring Complete])
```

---

## The 10 Cardinal Principles

1. **Preserve External Behavior**: Public APIs and runtime contracts must produce identical observable behavior.
2. **Establish Baseline First**: Verify passing tests and clean static checks before editing—never refactor broken code.
3. **Lock Down Safety Nets**: Expand test coverage across critical paths before high-churn edits.
4. **Take Baby Steps**: Make small, incremental modifications and verify tests after each isolated edit.
5. **Commit at Every Green State**: Create atomic checkpoint commits at every passing step for instant rollback.
6. **Trace Before Deleting**: Trace AST call trees and test mocks before deleting symbols; prune orphan tests synchronously.
7. **Full-Spectrum Verification**: Conclude every refactor with unit tests, typechecks, linters, formatter, and build.
8. **Enforce Shrink-Only Baselines**: Use tool baselines on legacy code so technical debt only decreases.
9. **Persistence & Contract Parity**: Run dry-run migration diffs to guarantee zero unintended schema drift.
10. **Hermetic Test Double Isolation**: Use in-memory dummy adapters/mocks to execute tests in sub-seconds without daemon dependencies.

*See [The Golden Rules of Refactoring](references/golden-rules-of-refactoring.md) for the complete rules catalog.*

---

## Wave-Ordering & Safety Checklist

For multi-module refactors spanning schemas, shared helpers, and UI:
- **Zero-Dependency Leaves First**: Extract client-safe shared constants/types and core primitives before parallel domain edits to prevent circular imports and repeated hotspot churn.
- **Pre-Migration Code Guards Before DDL**: Deploy code that stops writing malformed values or duplicate tuples before applying `CHECK` / `UNIQUE` / `NOT NULL` constraints, run read-only pre-flight checks, and bundle index/constraint changes into one migration.
- **Update Pinned Tests in Lockstep**: Identify tests pinning legacy imports, routes, or signatures before moving or deleting symbols and update them in the same atomic step.
- **Atomic Cross-Cutting Sweeps**: Execute broad terminology renames and generational hydration (`hydrationEpoch`) changes as isolated passes after domain fixes settle.

---

## Diagnostic Routing Matrix

| Problem Area | Symptoms & Topics | Authoritative Reference |
|---|---|---|
| **Diagnostic Catalog** | Index mapping symptoms to root causes and fixes | [Problem-to-Remediation Matrix](references/problem-to-remediation-matrix.md) |
| **Engineering Invariants** | Universal disciplines for data, UI, services, protocols & tooling | [Golden Rules of Refactoring](references/golden-rules-of-refactoring.md) |
| **Code Smells** | Smells with before/after diffs: micro-tools, untyped maps, clones | [Code Smells & Fixes](references/code-smells.md) |
| **UI & Components** | Container-Presenter, 3-tier layered hooks, notFound guards, URL state adapters | [UI & Component Refactoring](references/ui-and-component-refactoring.md) |
| **Config, Types & Enums** | Schema-validated env, route registries, domain models, gateway parity | [Config & Type Refactoring](references/configuration-and-type-refactoring.md) |
| **Design Patterns** | Action-Dispatcher, Boundary Guards, Pipelines, Builder, Facades | [Design Patterns](references/design-patterns-for-refactoring.md) |
| **Complexity & Hotspots** | Cognitive complexity, CRAP bounds on helpers, data-driven flattening, hook density | [Complexity & Hotspots](references/complexity-and-hotspots.md) |
| **Architecture & Cycles** | Composition root, engine unification, YAGNI pruning, cycle breaking | [Architectural Refactoring](references/architectural-refactoring-and-cycles.md) |
| **Tooling & Testability** | Scope calibration, test suite exclusion, security overrides, Noop adapters | [Tool-Assisted Refactoring](references/tool-assisted-refactoring.md) |
