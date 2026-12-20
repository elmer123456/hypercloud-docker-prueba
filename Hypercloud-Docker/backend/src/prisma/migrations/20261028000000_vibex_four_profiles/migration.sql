ALTER TABLE "VibeXSession"
  DROP CONSTRAINT IF EXISTS "VibeXSession_slot_check";

ALTER TABLE "VibeXSession"
  ADD CONSTRAINT "VibeXSession_slot_check"
  CHECK ("slot" BETWEEN 1 AND 4);