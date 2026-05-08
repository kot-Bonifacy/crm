-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_User" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "email" TEXT NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "firstName" TEXT NOT NULL,
    "lastName" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "bookable" BOOLEAN NOT NULL DEFAULT false,
    "color" TEXT,
    "bio" TEXT,
    "avatarUrl" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);
INSERT INTO "new_User" ("active", "avatarUrl", "bio", "color", "createdAt", "email", "firstName", "id", "lastName", "passwordHash", "role", "updatedAt") SELECT "active", "avatarUrl", "bio", "color", "createdAt", "email", "firstName", "id", "lastName", "passwordHash", "role", "updatedAt" FROM "User";
-- Backfill: istniejący pracownicy (role=EMPLOYEE) zachowują dotychczasową
-- semantykę "wykonuje usługi". Admin/recepcja domyślnie nie są bookable
-- — admin może później ręcznie ustawić bookable=true zaufanej recepcjonistce.
UPDATE "new_User" SET "bookable" = true WHERE "role" = 'EMPLOYEE';
DROP TABLE "User";
ALTER TABLE "new_User" RENAME TO "User";
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;
