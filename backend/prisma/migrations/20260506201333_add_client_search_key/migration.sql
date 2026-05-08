-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_Client" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "firstName" TEXT NOT NULL,
    "lastName" TEXT,
    "phone" TEXT NOT NULL,
    "email" TEXT,
    "notes" TEXT,
    "marketingConsent" BOOLEAN NOT NULL DEFAULT false,
    "rodoConsent" BOOLEAN NOT NULL DEFAULT false,
    "rodoConsentAt" DATETIME,
    "anonymizedAt" DATETIME,
    "searchKey" TEXT NOT NULL DEFAULT '',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);
INSERT INTO "new_Client" ("anonymizedAt", "createdAt", "email", "firstName", "id", "lastName", "marketingConsent", "notes", "phone", "rodoConsent", "rodoConsentAt", "updatedAt") SELECT "anonymizedAt", "createdAt", "email", "firstName", "id", "lastName", "marketingConsent", "notes", "phone", "rodoConsent", "rodoConsentAt", "updatedAt" FROM "Client";
DROP TABLE "Client";
ALTER TABLE "new_Client" RENAME TO "Client";
CREATE UNIQUE INDEX "Client_phone_key" ON "Client"("phone");
CREATE INDEX "Client_searchKey_idx" ON "Client"("searchKey");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;
