-- Design choice follows the account; NULL keeps whatever the browser already shows.
ALTER TABLE "User" ADD COLUMN "appearance" TEXT;
