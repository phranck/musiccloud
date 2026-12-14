-- A YouTube album is a playlist page, addressed by its `list` parameter. Album
-- links stored without that parameter open an empty playlist page (issue
-- #1248). `external_id` holds the playlist id of each of those rows, so the
-- link is rebuilt from it. Rows that already carry `list` are left alone.
UPDATE "album_service_links"
SET "url" = 'https://www.youtube.com/playlist?list=' || "external_id"
WHERE "service" = 'youtube'
  AND "url" = 'https://www.youtube.com/playlist'
  AND "external_id" LIKE 'OLAK5uy\_%';
--> statement-breakpoint
UPDATE "album_service_links"
SET "url" = 'https://music.youtube.com/playlist?list=' || "external_id"
WHERE "service" = 'youtube-music'
  AND "url" = 'https://music.youtube.com/playlist'
  AND "external_id" LIKE 'OLAK5uy\_%';
