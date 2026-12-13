Object.assign(process.env, { NODE_ENV: process.env.NODE_ENV ?? "test" });
process.env.DATABASE_URL ??= "postgresql://postgres:password@localhost:5432/demi_test";
process.env.DIRECT_URL ??= "postgresql://postgres:password@localhost:5432/demi_test";
process.env.IDENTITY_HASH_SECRET ??= "test-only-identity-hash-secret-32-characters";
process.env.DEMI_APP_SIGNING_SECRET ??= "test-only-app-signing-secret-distinct-32-characters";
// ADR-0037: a fixed test-only national ID key (32 bytes, base64); never used outside tests.
process.env.DEMI_NATIONAL_ID_KEYS ??= "1:dGVzdC1vbmx5LW5hdGlvbmFsLWlkLWtleS0zMmJ5dGU=";
process.env.DEMI_NATIONAL_ID_KEY_CURRENT ??= "1";
process.env.NEXT_PUBLIC_SUPABASE_URL ??= "https://test-project.supabase.co";
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ??= "test-anon-key";
