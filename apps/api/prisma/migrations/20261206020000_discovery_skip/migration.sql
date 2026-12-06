-- Stage 5: explicit skips in the discovery feed (separate from passive views).
CREATE TABLE "discovery_skips" (
    "id" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "profileId" UUID NOT NULL,
    "targetProfileId" UUID NOT NULL,
    CONSTRAINT "discovery_skips_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "discovery_skips_profileId_targetProfileId_key" ON "discovery_skips"("profileId", "targetProfileId");
CREATE INDEX "discovery_skips_profileId_createdAt_idx" ON "discovery_skips"("profileId", "createdAt" DESC);
ALTER TABLE "discovery_skips" ADD CONSTRAINT "discovery_skips_profileId_fkey" FOREIGN KEY ("profileId") REFERENCES "profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "discovery_skips" ADD CONSTRAINT "discovery_skips_targetProfileId_fkey" FOREIGN KEY ("targetProfileId") REFERENCES "profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;
