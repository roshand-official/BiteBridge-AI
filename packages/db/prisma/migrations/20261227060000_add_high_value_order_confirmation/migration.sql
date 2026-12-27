-- AlterTable
ALTER TABLE "order_confirmations" ADD COLUMN     "second_confirmed_at" TIMESTAMP(3),
ADD COLUMN     "second_token_hash" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "order_confirmations_second_token_hash_key" ON "order_confirmations"("second_token_hash");
