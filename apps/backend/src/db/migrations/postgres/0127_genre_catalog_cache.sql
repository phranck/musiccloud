CREATE TABLE "genre_deezer_matches" (
	"recording_mbid" uuid NOT NULL,
	"release_mbid" uuid NOT NULL,
	"destination" jsonb NOT NULL,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "genre_deezer_matches_recording_mbid_release_mbid_pk" PRIMARY KEY("recording_mbid","release_mbid")
);
--> statement-breakpoint
CREATE TABLE "genre_radio_cache" (
	"key" text PRIMARY KEY NOT NULL,
	"requested" integer NOT NULL,
	"recordings" jsonb NOT NULL,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL
);
