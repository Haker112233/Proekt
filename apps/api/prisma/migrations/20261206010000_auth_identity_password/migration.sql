-- Stage 3: password hash for EMAIL/PHONE password login.
-- Only a bcrypt hash is stored; the plaintext password never leaves the request scope.
ALTER TABLE "auth_identities" ADD COLUMN IF NOT EXISTS "passwordHash" TEXT;
