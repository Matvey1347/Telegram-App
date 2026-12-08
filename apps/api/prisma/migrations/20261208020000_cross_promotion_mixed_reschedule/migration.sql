ALTER TABLE "CrossPromotionNativeRescheduleOperation"
  ADD COLUMN "localResults" JSONB NOT NULL DEFAULT '[]',
  ADD COLUMN "localResultPlanRevision" TIMESTAMP(3),
  ADD CONSTRAINT "CrossPromotionNativeReschedule_local_result_check" CHECK (
    jsonb_typeof("localResults") = 'array' AND
    ((jsonb_array_length("localResults") = 0 AND "localResultPlanRevision" IS NULL)
      OR (jsonb_array_length("localResults") > 0 AND "localResultPlanRevision" IS NOT NULL))
  );
