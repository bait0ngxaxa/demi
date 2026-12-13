-- ADR-0037 (NID-D2): the Thai national ID, encrypted with AES-256-GCM, for the report export column D "ID" only.
-- A separate table so no existing Person select can return it; one row per Person, removed with the Person.
-- The application writes it when a Person is created from a national ID and backfills a matched Person that has
-- none. No data is migrated: existing Persons get a row on their next roster import or workforce add.

-- CreateTable
CREATE TABLE "PersonNationalIdentity" (
    "personId" UUID NOT NULL,
    "ciphertext" BYTEA NOT NULL,
    "iv" BYTEA NOT NULL,
    "authTag" BYTEA NOT NULL,
    "keyVersion" INTEGER NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "PersonNationalIdentity_pkey" PRIMARY KEY ("personId")
);

-- AddForeignKey
ALTER TABLE "PersonNationalIdentity" ADD CONSTRAINT "PersonNationalIdentity_personId_fkey" FOREIGN KEY ("personId") REFERENCES "Person"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- A 96-bit GCM IV, a 128-bit tag, a positive key version, and the 13 encrypted digits (GCM keeps the length).
ALTER TABLE "PersonNationalIdentity"
ADD CONSTRAINT "PersonNationalIdentity_iv_length" CHECK (octet_length("iv") = 12),
ADD CONSTRAINT "PersonNationalIdentity_auth_tag_length" CHECK (octet_length("authTag") = 16),
ADD CONSTRAINT "PersonNationalIdentity_key_version_positive" CHECK ("keyVersion" > 0),
ADD CONSTRAINT "PersonNationalIdentity_ciphertext_length" CHECK (octet_length("ciphertext") = 13);

ALTER TABLE "PersonNationalIdentity" ENABLE ROW LEVEL SECURITY;
REVOKE ALL PRIVILEGES ON TABLE "PersonNationalIdentity" FROM PUBLIC;

-- Supabase Data API roles are absent from the plain PostgreSQL integration database.
DO $$
DECLARE
    data_api_role NAME;
BEGIN
    FOR data_api_role IN
        SELECT rolname
        FROM pg_roles
        WHERE rolname IN ('anon', 'authenticated', 'service_role')
    LOOP
        EXECUTE format(
            'REVOKE ALL PRIVILEGES ON TABLE public."PersonNationalIdentity" FROM %I',
            data_api_role
        );
    END LOOP;
END
$$;
