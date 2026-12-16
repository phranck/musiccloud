ALTER TABLE "artist_cache" ADD COLUMN "profile_complete" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "artist_cache" ADD COLUMN "tracks_complete" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "artist_cache" ADD COLUMN "events_complete" boolean DEFAULT true NOT NULL;