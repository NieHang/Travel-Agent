-- AlterTable
ALTER TABLE "conversations" ADD COLUMN     "tripClaimMessageId" TEXT,
ADD COLUMN     "tripClaimedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "messages" ADD COLUMN     "replyToMessageId" TEXT;

-- CreateIndex
CREATE INDEX "messages_conversationId_replyToMessageId_idx" ON "messages"("conversationId", "replyToMessageId");
