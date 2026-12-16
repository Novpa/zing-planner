-- Merged cells in tables (Excel-style): each block lists its row and column ids.
ALTER TABLE "DataTable" ADD COLUMN "merges" JSONB NOT NULL DEFAULT '[]';
