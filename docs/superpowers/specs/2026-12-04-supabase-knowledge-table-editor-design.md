# Supabase Knowledge Table Editor

Date: 2026-12-04
Status: implemented and verified on a local test database. Live connection and database-role verification pending.

## Scope and access

Add a Thai-labelled “ข้อมูล Supabase” page in ChatAdminWeb with tabs for public.bot_faqs and public.bot_products in the chatbot project. The table shows every column and supports browsing every row through server-side pagination. Provide text search over meaningful columns, an exact source-file filter, and a row detail view for full text, JSON and item IDs. Add, edit and delete target one row. Display the affected row in the delete confirmation.

Use the existing Superadmin access model for the page, navigation and every API request, and the existing admin audit trail for mutations. The browser calls ChatAdminWeb only. The server connects with a dedicated Postgres role whose grants are limited to the two tables and the operations and sequences they require. Keep credentials in server runtime configuration. Validate role grants and RLS explicitly in a test environment. Use parameterized values and fixed table/column definitions. Add no public endpoints, general SQL console or arbitrary schema access.

## Workbook contract

Export .xlsx for the whole selected table or for one source file, for all matching rows within the selected scope and all columns, independent of the on-screen page and text search. Include stable column names and template metadata. Preserve Thai text, blanks versus nulls, line breaks, JSON source details, bigint IDs and bigint array items. Export IDs as text when Excel could round them. Preserve values exceeding Excel's cell limit with an explicit continuation sheet and verify this in the round-trip test. Write user data as values, never active formulas.

For the first release Import accepts the workbook format produced by this feature. A single-source export uses the original source filename for easy re-upload. For a whole-table workbook, choose exactly one source group in the preview for each import; the uploaded whole-table filename cannot select a replacement target. A single-source workbook imported as a new set must explicitly identify its new basename and confirm the target. Exact filenames include the extension. The server compares the selected target within the selected table to source.file. A different extension, case or filename is a separate source. Preview shows the exact target, existing and incoming row counts, and how many rows would be added, edited or deleted. A missing source or incompatible sheet is a validation error. An empty replacement is rejected in Import.

## Replacement behavior

Validate workbook structure, size, cell types, known table constraints and source scope before confirmation. The database enforces any additional constraints when the transaction runs. Reject formulas and malformed or oversized workbooks. The preview binds the file, table, target and current matching rows to the confirmation. On Apply, verify the same inputs and re-check the current source snapshot in the database transaction; a changed snapshot requires a fresh preview.

Use one transaction for the replacement. Preserve IDs of rows from that same source that are retained by ID, assign identities for new rows, and delete only rows of the selected source absent from the confirmed workbook. Never accept a workbook ID as authorization to modify a row from another source. source_index is unique across each table, so retain existing values for matched rows and assign indexes for new rows under a database lock shared by the mutation paths. Any error rolls back the whole replacement. A new source assigns new identities and indexes for all incoming rows. It cannot modify an existing source. Record actor, table, source and counts in the audit log.

## Verification

Run behavioral tests on test data for access control, full paginated browsing and search, CRUD, exact filename isolation, export/import equality, cross-source IDs, stale preview, and rollback on failed replacement. Verify a workbook with Thai, JSON, nulls, long values and bigint values opens and round-trips. Verify the admin page through the browser with the existing permissions. Use a test database for mutation checks and do not apply changes to production as part of implementation. Verify type checking and the diff before review.

## Current evidence

Read-only Supabase inspection found 5,533 FAQ rows across 10 .xlsx filenames and 1,648 product rows across 21 .xlsx filenames, all with populated source.file. Both tables have a generated bigint id, a unique source_index and object-valued source. Products additionally include nullable fields and bigint[] item_ids. The original Excel formats are outside the first release contract until an example or a documented mapping is available.
