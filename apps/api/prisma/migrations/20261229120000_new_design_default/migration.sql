-- The new design becomes the default: everyone saved on the old one moves once, the theme stays.
-- NULL and unknown values already show the default. "classic" can be chosen again afterwards.
UPDATE "User"
SET "appearance" = 'v2.' || split_part("appearance", '.', 2)
WHERE "appearance" LIKE 'classic.%';
