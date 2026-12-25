-- «Оплата будет позже»: the account the money of an unpaid deal is expected on.
-- A nullable column with no default, index or foreign key: a catalogue-only change that
-- neither rewrites nor scans the table. The account is a hint, so one that was archived
-- or deleted later needs no cleanup here.
ALTER TABLE "TelegramAdSale" ADD COLUMN "expectedAccountId" TEXT;
