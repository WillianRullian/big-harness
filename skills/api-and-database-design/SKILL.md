---
name: api-and-database-design
description: >-
  Use this skill when designing or modifying REST/RPC APIs, database schemas,
  migrations, indexes, query performance, or seed scripts. Enforces idempotent
  contracts, expand-and-contract migrations, N+1 prevention, and tenant-safe queries.
---

# API & Database Design Guidelines

Design resilient APIs and database changes as explicit, backward-compatible contracts before writing implementation code.

## 1. API Contracts (REST & RPC)
- **Strict boundary validation**: Validate request params, headers, and payloads at the edge using explicit schemas; reject unknown or malformed fields with structured `4xx` responses.
- **Consistent error envelope**: Return uniform, non-leaking errors (`{ code, message, details?, requestId }`)—never expose raw SQL errors, stack traces, or internal paths.
- **Idempotency & Concurrency**: Require `Idempotency-Key` support (or conditional `ETag`/`version` checks) for mutating retries (`POST`/payments/orders) and use atomic state transitions.
- **Pagination & Bounds**: Default to cursor/keyset pagination (`limit` capped to a safe maximum, e.g., `100`) instead of unbounded `OFFSET` scans.
- **Backward compatibility**: Prefer additive fields and versioned endpoints over breaking payload mutations.

## 2. Database Schemas & Zero-Downtime Migrations
- **Expand-and-Contract**: Split breaking schema changes into safe phases: (1) add nullable/defaulted column or new table, (2) backfill + dual-write, (3) switch readers, (4) drop legacy artifacts later.
- **Lock awareness**: Flag operations that acquire heavy table locks (`ALTER TABLE`, full-table backfills, unindexed FK checks); batch backfills and prefer concurrent index creation where supported.
- **Reversible migrations**: Pair every up-migration with an explicit rollback or forward-recovery strategy.

### Executable Migration Sensor
Run the bundled SQL migration auditor before applying schema changes:
```bash
node ./scripts/audit-sql-migrations.mjs <migration.sql-or-dir>
```
See [audit-sql-migrations.mjs](./scripts/audit-sql-migrations.mjs) (blocks unguarded `DROP TABLE`/`DROP COLUMN`/`TRUNCATE`, `NOT NULL` without `DEFAULT`, and `UPDATE`/`DELETE` missing `WHERE`; warns on non-concurrent indexes and column renames).

## 3. Indexing, Queries & Deterministic Seeds
- **Prevent N+1 queries**: Batch lookups (`WHERE id IN (...)`), use explicit joins/dataloaders, and verify query counts in integration tests.
- **Composite index order**: Order index columns by equality predicates first, then sort/range predicates; always index foreign-key columns used in joins or cascades.
- **Tenant & injection safety**: Use parameterized queries exclusively (zero string interpolation) and enforce tenant/user authorization predicates in every data-access query.
- **Idempotent seeds**: Write seed scripts using deterministic IDs and upserts so re-runs produce identical state without duplicate errors.
