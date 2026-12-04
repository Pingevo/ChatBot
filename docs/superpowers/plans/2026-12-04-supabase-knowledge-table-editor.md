# Supabase Knowledge Table Editor Implementation Plan

**Goal** Add a local, reviewable editor for all rows and columns of FAQ and products.

**Design** See the adjacent Supabase editor spec. The AdminWeb session controls access. A server-only PostgreSQL adapter owns the constrained queries, and the workbook adapter owns the round trip.

1. Cover workbook round trip, filename targeting, cross-source IDs, stale preview and rollback with executable tests.
2. Implement a fixed schema and CRUD with parameterized SQL, bulk replacement within one transaction, and safe workbook preview/import and full export.
3. Wire AdminWeb navigation, permissions, searchable grid, row editor and import preview. Use a local example dataset for browser verification if production credentials are unavailable.
4. Verify behavior, type checking and local browser use. Document the runtime config and record the ledger. Keep the work in the working tree for review.
