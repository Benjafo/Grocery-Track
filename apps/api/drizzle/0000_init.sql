-- First migration. No tables yet (they arrive in M1).
-- pg_trgm powers fuzzy ingredient matching from M2 onward.
CREATE EXTENSION IF NOT EXISTS pg_trgm;
