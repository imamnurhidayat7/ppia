-- Columns that schema.prisma has had for a while but no migration created.
--
-- They reached the hosted database through `prisma db push`, so a database
-- built only from migrations (a new environment, a restore, CI) was missing
-- them and event registration failed. Every statement is idempotent: on a
-- database that already has these columns this migration changes nothing.

-- AlterTable
ALTER TABLE "Event" ADD COLUMN IF NOT EXISTS "locationMapUrl" TEXT;
ALTER TABLE "Event" ADD COLUMN IF NOT EXISTS "registrationFields" JSONB;

-- AlterTable: guest registrations (no linked account) and form answers
ALTER TABLE "EventRegistration" ADD COLUMN IF NOT EXISTS "guestEmail" TEXT;
ALTER TABLE "EventRegistration" ADD COLUMN IF NOT EXISTS "guestName" TEXT;
ALTER TABLE "EventRegistration" ADD COLUMN IF NOT EXISTS "responses" JSONB;
ALTER TABLE "EventRegistration" ALTER COLUMN "userId" DROP NOT NULL;

-- CreateIndex
CREATE INDEX IF NOT EXISTS "EventRegistration_eventId_guestEmail_idx" ON "EventRegistration"("eventId", "guestEmail");
