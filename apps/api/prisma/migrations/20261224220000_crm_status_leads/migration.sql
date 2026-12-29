-- The "Заливы" CRM tab. Adding an enum value rewrites nothing.
ALTER TYPE "TelegramCrmManualSalesStatus" ADD VALUE IF NOT EXISTS 'LEADS';
