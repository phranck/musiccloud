CREATE TABLE "musicbrainz_releases" (
	"release_mbid" uuid PRIMARY KEY NOT NULL,
	"release_group_mbid" uuid NOT NULL,
	"primary_type" text,
	"artist_mbids" uuid[] NOT NULL,
	"digital" boolean NOT NULL,
	"barcode" text,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL
);
