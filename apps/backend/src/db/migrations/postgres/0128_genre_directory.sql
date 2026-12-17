CREATE TABLE "genre_directory" (
	"mbid" uuid PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "genre_directory_name_unique" UNIQUE("name")
);
--> statement-breakpoint
CREATE TABLE "genre_tile_images" (
	"genre_mbid" uuid PRIMARY KEY NOT NULL,
	"jpeg" "bytea" NOT NULL,
	"sha256" text NOT NULL,
	"perceptual_hash" text NOT NULL,
	"title" text NOT NULL,
	"source_url" text,
	"creator" text NOT NULL,
	"license" text NOT NULL,
	"license_url" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "genre_tile_images_sha256_unique" UNIQUE("sha256"),
	CONSTRAINT "genre_tile_images_perceptual_hash_unique" UNIQUE("perceptual_hash"),
	CONSTRAINT "genre_tile_images_source_url_unique" UNIQUE("source_url")
);
--> statement-breakpoint
ALTER TABLE "genre_tile_images" ADD CONSTRAINT "genre_tile_images_genre_mbid_genre_directory_mbid_fk" FOREIGN KEY ("genre_mbid") REFERENCES "public"."genre_directory"("mbid") ON DELETE no action ON UPDATE no action;