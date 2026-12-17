/**
 * Import the illustrated directory once from the exported manifest and its tiles/ folder.
 * Run with the configured database and tsx src/scripts/import-genre-illustrations.ts <manifest.json>.
 * Validate all files before taking the locks. Repeating the import never replaces an existing tile.
 */
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { Jimp } from "jimp";
import { closeDatabasePool, withDatabaseTransaction } from "../db/pool.js";
import { genreDisplayName } from "../services/genre-artwork/genre-key.js";
import { isMbid } from "../services/genre-search/release-cache.js";

interface Entry {
  mbid: string;
  name: string;
  file: string;
  sha256: string;
}

async function readIllustrations(manifest: string) {
  const entries: Entry[] = JSON.parse(await readFile(manifest, "utf8"));
  if (!Array.isArray(entries) || entries.length < 250) throw new Error("Incomplete genre manifest");
  const tiles = new Map<string, { name: string; sha256: string; jpeg: Buffer; hash: string }>();
  const names = new Set<string>();
  const hashes = new Set<string>();
  for (const { mbid, name, file, sha256 } of entries) {
    if (
      !isMbid(mbid) ||
      mbid !== mbid.toLowerCase() ||
      tiles.has(mbid) ||
      typeof name !== "string" ||
      !name.trim() ||
      name !== name.trim().toLowerCase() ||
      /[,|]/.test(name) ||
      names.has(name) ||
      typeof file !== "string" ||
      !/^[a-z0-9-]+\.jpg$/.test(file)
    ) {
      throw new Error("Invalid or duplicate genre entry");
    }
    const jpeg = await readFile(join(dirname(manifest), "tiles", file));
    if (createHash("sha256").update(jpeg).digest("hex") !== sha256) throw new Error(`Invalid checksum for ${name}`);
    const image = await Jimp.read(jpeg);
    if (image.mime !== "image/jpeg" || image.width !== image.height || image.width < 250) {
      throw new Error(`Invalid square JPEG for ${name}`);
    }
    const hash = image.pHash();
    if (hashes.has(hash)) throw new Error(`Duplicate illustration for ${name}`);
    hashes.add(hash);
    names.add(name);
    tiles.set(mbid, { name, sha256, jpeg, hash });
  }
  return tiles;
}

export async function importGenreIllustrations(manifest: string) {
  const tiles = await readIllustrations(manifest);
  return withDatabaseTransaction(async (client) => {
    await client.query("LOCK TABLE genre_directory, genre_tile_images IN SHARE ROW EXCLUSIVE MODE");
    const genres = Array.from(tiles, ([mbid, { name }]) => ({ mbid, name }));
    await client.query(
      `INSERT INTO genre_directory (mbid, name)
       SELECT mbid, name FROM jsonb_to_recordset($1::jsonb) AS source(mbid uuid, name text)
        WHERE NOT EXISTS (SELECT 1 FROM genre_directory)`,
      [JSON.stringify(genres)],
    );
    const { rows } = await client.query<{ mbid: string; name: string; sha256: string | null }>(
      `SELECT d.mbid, d.name, i.sha256 FROM genre_directory d
       LEFT JOIN genre_tile_images i ON i.genre_mbid = d.mbid`,
    );
    if (rows.length !== tiles.size) throw new Error("Genre directory differs from the manifest");
    let inserted = 0;
    for (const { mbid, name, sha256 } of rows) {
      const tile = tiles.get(mbid);
      if (!tile || tile.name !== name || (sha256 !== null && tile.sha256 !== sha256)) {
        throw new Error(`Refusing to replace existing genre or illustration for ${name}`);
      }
      if (sha256 !== null) continue;
      await client.query(
        `INSERT INTO genre_tile_images (genre_mbid, jpeg, sha256, perceptual_hash, title, creator, license)
         VALUES ($1, $2, $3, $4, $5, 'musiccloud / OpenAI ImageGen', 'Original AI-generated artwork for musiccloud')`,
        [mbid, tile.jpeg, tile.sha256, tile.hash, genreDisplayName(name)],
      );
      inserted++;
    }
    return { genres: rows.length, inserted };
  }, "import_genre_illustrations");
}

if (typeof module !== "undefined" && require.main === module) {
  importGenreIllustrations(process.argv[2])
    .then(({ genres, inserted }) => console.log(`Verified ${genres} genres, inserted ${inserted} illustrations.`))
    .catch((error) => {
      console.error(error instanceof Error ? error.message : "Genre import failed");
      process.exitCode = 1;
    })
    .finally(closeDatabasePool);
}
