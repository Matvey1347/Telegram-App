ALTER TABLE "CrossPromotionPlan" ADD COLUMN "revision" INTEGER NOT NULL DEFAULT 0;

-- A database trigger covers Prisma, raw SQL and every writer alike. Two writes
-- in the same millisecond share an updatedAt, but never a revision, so a
-- conditional write on the revision cannot pass after a concurrent change.
CREATE FUNCTION "cross_promotion_plan_revision"() RETURNS trigger AS $$
BEGIN
  NEW."revision" := OLD."revision" + 1;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "cross_promotion_plan_revision_trigger"
BEFORE UPDATE ON "CrossPromotionPlan"
FOR EACH ROW EXECUTE FUNCTION "cross_promotion_plan_revision"();
