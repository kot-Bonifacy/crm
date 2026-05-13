-- AlterTable
ALTER TABLE "AppointmentService" ADD COLUMN "originalPrice" DECIMAL;

-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_Appointment" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "clientId" INTEGER NOT NULL,
    "employeeId" INTEGER NOT NULL,
    "startAt" DATETIME NOT NULL,
    "endAt" DATETIME NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'BOOKED',
    "source" TEXT NOT NULL DEFAULT 'STAFF',
    "cancelToken" TEXT,
    "cancelTokenExpiresAt" DATETIME,
    "cancelledAt" DATETIME,
    "cancelledReason" TEXT,
    "totalPrice" DECIMAL NOT NULL DEFAULT 0,
    "totalDuration" INTEGER NOT NULL DEFAULT 0,
    "discountPercent" INTEGER NOT NULL DEFAULT 0,
    "loyaltyTier" INTEGER NOT NULL DEFAULT 0,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Appointment_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Appointment_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
INSERT INTO "new_Appointment" ("cancelToken", "cancelTokenExpiresAt", "cancelledAt", "cancelledReason", "clientId", "createdAt", "employeeId", "endAt", "id", "source", "startAt", "status", "totalDuration", "totalPrice", "updatedAt") SELECT "cancelToken", "cancelTokenExpiresAt", "cancelledAt", "cancelledReason", "clientId", "createdAt", "employeeId", "endAt", "id", "source", "startAt", "status", "totalDuration", "totalPrice", "updatedAt" FROM "Appointment";
DROP TABLE "Appointment";
ALTER TABLE "new_Appointment" RENAME TO "Appointment";
CREATE UNIQUE INDEX "Appointment_cancelToken_key" ON "Appointment"("cancelToken");
CREATE INDEX "Appointment_employeeId_startAt_idx" ON "Appointment"("employeeId", "startAt");
CREATE INDEX "Appointment_clientId_idx" ON "Appointment"("clientId");
CREATE INDEX "Appointment_status_startAt_idx" ON "Appointment"("status", "startAt");
CREATE TABLE "new_LoyaltyCard" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "clientId" INTEGER NOT NULL,
    "visitsCount" INTEGER NOT NULL DEFAULT 0,
    "totalSpent" DECIMAL NOT NULL DEFAULT 0,
    "rewardsEarned" INTEGER NOT NULL DEFAULT 0,
    "rewardsUsed" INTEGER NOT NULL DEFAULT 0,
    "manualDiscountPercent" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "LoyaltyCard_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO "new_LoyaltyCard" ("clientId", "id", "rewardsEarned", "rewardsUsed", "totalSpent", "updatedAt", "visitsCount") SELECT "clientId", "id", "rewardsEarned", "rewardsUsed", "totalSpent", "updatedAt", "visitsCount" FROM "LoyaltyCard";
DROP TABLE "LoyaltyCard";
ALTER TABLE "new_LoyaltyCard" RENAME TO "LoyaltyCard";
CREATE UNIQUE INDEX "LoyaltyCard_clientId_key" ON "LoyaltyCard"("clientId");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;
