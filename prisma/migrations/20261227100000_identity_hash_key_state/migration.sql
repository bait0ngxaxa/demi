-- ADR-0046: which keys made the stored identity, session and LINE hashes. One row, written by the first guarded write and
-- by the rotation command. "checkValue" is the hash of a fixed text; no secret and nothing about a person.
CREATE TABLE "IdentityHashKeyState" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "layers" INTEGER NOT NULL,
    "checkValue" CHAR(64) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "IdentityHashKeyState_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "IdentityHashKeyState_single_row_check" CHECK ("id" = 1),
    CONSTRAINT "IdentityHashKeyState_layers_check" CHECK ("layers" > 0)
);

ALTER TABLE "IdentityHashKeyState" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON "IdentityHashKeyState" FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON "IdentityHashKeyState" FROM anon;
  END IF;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON "IdentityHashKeyState" FROM authenticated;
  END IF;
END $$;
