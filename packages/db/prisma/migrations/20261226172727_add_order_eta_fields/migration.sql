-- AlterTable
ALTER TABLE "orders" ADD COLUMN     "distance_km" DOUBLE PRECISION,
ADD COLUMN     "estimated_prep_minutes" INTEGER,
ADD COLUMN     "estimated_total_minutes" INTEGER,
ADD COLUMN     "estimated_travel_minutes" INTEGER,
ADD COLUMN     "eta_basis" TEXT;
