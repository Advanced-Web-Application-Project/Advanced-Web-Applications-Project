import sharp from "sharp";
import { createHash, randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { mkdir, lstat, open, link, unlink, rename } from "node:fs/promises";
import { join } from "node:path";

export const POSTER_CACHE_MAX_AGE_MS = 180 * 86400000;
export const POSTER_MAX_BYTES = 5 * 1024 * 1024;
export const POSTER_KEY = /^(?:tmdb-)?[a-f0-9]{64}\.(?:jpg|png|webp)$/;
export const POSTER_TYPES = ["image/jpeg", "image/png", "image/webp"];
export function posterError(status, code, message) {
  return Object.assign(new Error(message), { status, code });
}
const invalid = () =>
  posterError(
    400,
    "INVALID_POSTER",
    "Choose a valid, non-animated JPEG, PNG or WebP image up to 5 MB and 8 megapixels.",
  );
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");

export function createPosterStorage(directory) {
  if (!directory) return null;
  const folder = join(directory, "posters");
  let active = 0;
  async function read(key, { checkAge = true } = {}) {
    if (!POSTER_KEY.test(key))
      throw posterError(404, "POSTER_NOT_FOUND", "Poster not found.");
    const file = await open(
      join(folder, key),
      constants.O_RDONLY | constants.O_NOFOLLOW,
    );
    try {
      const stat = await file.stat();
      if (!stat.isFile() || stat.size > POSTER_MAX_BYTES) throw invalid();
      if (checkAge && key.startsWith("tmdb-")) {
        const metadataFile = await open(
          join(folder, key + ".json"),
          constants.O_RDONLY | constants.O_NOFOLLOW,
        );
        let metadata;
        try {
          if ((await metadataFile.stat()).size > 4096)
            throw Error("Invalid media metadata");
          metadata = JSON.parse(await metadataFile.readFile("utf8"));
        } finally {
          await metadataFile.close();
        }
        const age = Date.now() - Date.parse(metadata.fetchedAt);
        if (!Number.isFinite(age) || age < 0 || age >= POSTER_CACHE_MAX_AGE_MS)
          throw posterError(
            410,
            "POSTER_REFRESH_REQUIRED",
            "Poster refresh is required.",
          );
      }
      return await file.readFile();
    } finally {
      await file.close();
    }
  }
  return {
    read,
    async storeProviderOriginal(bytes, sourceUrl) {
      if (
        !Buffer.isBuffer(bytes) ||
        !bytes.length ||
        bytes.length > POSTER_MAX_BYTES
      )
        throw invalid();
      if (active >= 2)
        throw posterError(
          429,
          "POSTER_BUSY",
          "Poster processing is busy. Please try again.",
        );
      active++;
      try {
        let format;
        try {
          const image = sharp(bytes, {
            limitInputPixels: 8000000,
            failOn: "warning",
            sequentialRead: true,
          });
          const metadata = await image.metadata();
          if (
            !["jpeg", "png", "webp"].includes(metadata.format) ||
            (metadata.pages ?? 1) !== 1
          )
            throw invalid();
          await image.timeout({ seconds: 5 }).raw().toBuffer(); // Validate the complete image without modifying stored provider bytes.
          format = metadata.format === "jpeg" ? "jpg" : metadata.format;
        } catch {
          throw invalid();
        }
        await mkdir(folder, { recursive: true, mode: 0o700 });
        if (!(await lstat(folder)).isDirectory())
          throw Error("Invalid media directory");
        const key = `tmdb-${hash(bytes)}.${format}`;
        let sourceUrls = [sourceUrl],
          provenanceIncomplete = false;
        let previous;
        try {
          const file = await open(
            join(folder, key + ".json"),
            constants.O_RDONLY | constants.O_NOFOLLOW,
          );
          try {
            const stat = await file.stat();
            if (!stat.isFile() || stat.size > 4096)
              throw Error("Invalid media metadata");
            previous = JSON.parse(await file.readFile("utf8"));
          } finally {
            await file.close();
          }
          const sources = previous.sourceUrls ?? [previous.sourceUrl];
          if (
            !Array.isArray(sources) ||
            sources.some(
              (source) => typeof source !== "string" || source.length > 512,
            )
          )
            throw Error("Invalid source provenance");
          sourceUrls = [...new Set([...sources, sourceUrl])];
          provenanceIncomplete = previous.provenanceIncomplete === true;
        } catch (error) {
          if (error.code !== "ENOENT") throw error;
          try {
            await lstat(join(folder, key));
            provenanceIncomplete = true;
          } catch (error) {
            if (error.code !== "ENOENT") throw error;
          }
        }
        if (sourceUrls.length > 16)
          throw Error("Source provenance needs operator review");

        const temporary = join(folder, `${randomUUID()}.tmp`);
        try {
          const file = await open(temporary, "wx", 0o600);
          try {
            await file.writeFile(bytes);
            await file.sync();
          } finally {
            await file.close();
          }
          try {
            await link(temporary, join(folder, key));
          } catch (error) {
            if (error.code !== "EEXIST") throw error;
            if (hash(await read(key, { checkAge: false })) !== hash(bytes))
              throw Error("Stored media mismatch");
          }
          const record = JSON.stringify({
            sourceUrl,
            sourceUrls,
            provenanceIncomplete,
            fetchedAt: new Date().toISOString(),
            refreshBeforeDays: 180,
          });
          if (Buffer.byteLength(record) > 4096)
            throw Error("Source provenance needs operator review");
          const metadata = await open(temporary + ".json", "wx", 0o600);
          try {
            await metadata.writeFile(record);
            await metadata.sync();
          } finally {
            await metadata.close();
          }
          await rename(temporary + ".json", join(folder, key + ".json"));
        } finally {
          await unlink(temporary).catch(() => {});
          await unlink(temporary + ".json").catch(() => {});
        }
        return key;
      } finally {
        active--;
      }
    },
    async store(bytes, contentType) {
      if (
        !Buffer.isBuffer(bytes) ||
        !bytes.length ||
        bytes.length > POSTER_MAX_BYTES ||
        !POSTER_TYPES.includes(contentType)
      )
        throw invalid();
      if (active >= 2)
        throw posterError(
          429,
          "POSTER_BUSY",
          "Poster processing is busy. Please try again.",
        );
      active++;
      try {
        let output;
        try {
          const image = sharp(bytes, {
            limitInputPixels: 8000000,
            failOn: "warning",
            sequentialRead: true,
          });
          const metadata = await image.metadata();
          if (
            !["jpeg", "png", "webp"].includes(metadata.format) ||
            (metadata.pages ?? 1) !== 1 ||
            `image/${metadata.format}` !== contentType
          )
            throw invalid();
          output = await image
            .timeout({ seconds: 5 })
            .rotate()
            .resize({
              width: 1200,
              height: 1800,
              fit: "inside",
              withoutEnlargement: true,
            })
            .flatten({ background: "#100f10" })
            .jpeg({ quality: 85 })
            .toBuffer();
          if (output.length > POSTER_MAX_BYTES) throw invalid();
        } catch {
          throw invalid();
        }
        await mkdir(folder, { recursive: true, mode: 0o700 });
        if (!(await lstat(folder)).isDirectory())
          throw Error("Invalid media directory");
        const key = `${hash(output)}.jpg`;
        const temporary = join(folder, `${randomUUID()}.tmp`);
        try {
          const file = await open(temporary, "wx", 0o600);
          try {
            await file.writeFile(output);
            await file.sync();
          } finally {
            await file.close();
          }
          try {
            await link(temporary, join(folder, key));
          } catch (error) {
            if (error.code !== "EEXIST") throw error;
            if (hash(await read(key)) !== hash(output))
              throw Error("Stored media mismatch");
          }
        } finally {
          await unlink(temporary).catch(() => {});
        }
        return key;
      } finally {
        active--;
      }
    },
  };
}
