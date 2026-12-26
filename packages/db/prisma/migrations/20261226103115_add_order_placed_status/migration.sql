-- AlterEnum
ALTER TYPE "OrderStatus" ADD VALUE 'PLACED';

-- DropIndex
DROP INDEX "orders_cart_id_key";

-- CreateIndex
CREATE INDEX "orders_cart_id_idx" ON "orders"("cart_id");
