/*
  Warnings:

  - You are about to drop the column `notes` on the `Client` table. All the data in the column will be lost.

*/
-- CreateTable
CREATE TABLE "ClientMainNote" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "clientId" INTEGER NOT NULL,
    "body" TEXT NOT NULL,
    "visibility" TEXT NOT NULL DEFAULT 'TEAM',
    "authorId" INTEGER NOT NULL,
    "lastEditedById" INTEGER NOT NULL,
    "lastEditedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "ClientMainNote_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "ClientMainNote_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "ClientMainNote_lastEditedById_fkey" FOREIGN KEY ("lastEditedById") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_Client" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "firstName" TEXT NOT NULL,
    "lastName" TEXT,
    "phone" TEXT NOT NULL,
    "email" TEXT,
    "marketingConsent" BOOLEAN NOT NULL DEFAULT false,
    "rodoConsent" BOOLEAN NOT NULL DEFAULT false,
    "rodoConsentAt" DATETIME,
    "anonymizedAt" DATETIME,
    "searchKey" TEXT NOT NULL DEFAULT '',
    "locale" TEXT NOT NULL DEFAULT 'PL',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);
INSERT INTO "new_Client" ("anonymizedAt", "createdAt", "email", "firstName", "id", "lastName", "locale", "marketingConsent", "phone", "rodoConsent", "rodoConsentAt", "searchKey", "updatedAt") SELECT "anonymizedAt", "createdAt", "email", "firstName", "id", "lastName", "locale", "marketingConsent", "phone", "rodoConsent", "rodoConsentAt", "searchKey", "updatedAt" FROM "Client";
DROP TABLE "Client";
ALTER TABLE "new_Client" RENAME TO "Client";
CREATE UNIQUE INDEX "Client_phone_key" ON "Client"("phone");
CREATE INDEX "Client_searchKey_idx" ON "Client"("searchKey");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

-- CreateIndex
CREATE UNIQUE INDEX "ClientMainNote_clientId_key" ON "ClientMainNote"("clientId");
