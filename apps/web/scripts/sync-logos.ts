#!/usr/bin/env node
// Syncs a local logo catalog to the cloud: uploads any missing or changed
// SVGs to R2 and upserts any missing/changed rows into the D1 logo_metadata
// table. Safe to re-run — unchanged R2 objects are left alone, and D1 rows
// are only written when they don't exist yet or their fields differ.
// A changed SVG is uploaded under a new key, because logos are served as
// immutable (src/server.ts). The old object stays in the bucket.
// Nothing is synced if any SVG of the catalog has a white background.
//
// The catalog follows the VARIANT env var (default `tech`):
//   tech  → @slogodle/logos       + public/logos                 → bucket `logos`
//   brand → @slogodle/brand-logos + packages/brand-logos/assets  → bucket `brand-logos`
// Every logo_metadata statement is scoped to that brand.
//
// Usage: pnpm --filter web run sync-logos         (tech)
//        pnpm --filter web run sync-logos:brand   (brand). Both load apps/web/.env

import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { LOGOS as BRAND_LOGOS } from "@slogodle/brand-logos";
import { LOGOS as TECH_LOGOS } from "@slogodle/logos";
import type { Logo } from "@slogodle/logos";
import { optimize } from "svgo";
import { hasWhiteBackground } from "./white-background.ts";

const __dirname = import.meta.dirname;

interface Catalog {
  logos: Logo[];
  logosDir: string;
  bucket: string;
}

const CATALOGS: Record<string, Catalog> = {
  tech: {
    logos: TECH_LOGOS,
    logosDir: join(__dirname, "../public/logos"),
    bucket: "logos",
  },
  brand: {
    logos: BRAND_LOGOS,
    logosDir: join(__dirname, "../../../packages/brand-logos/assets"),
    bucket: "brand-logos",
  },
};

const brandId = process.env.VARIANT ?? "tech";
const catalog = Object.hasOwn(CATALOGS, brandId)
  ? CATALOGS[brandId]
  : undefined;
if (!catalog) {
  throw new Error(
    `Unknown VARIANT "${brandId}" (expected one of: ${Object.keys(CATALOGS).join(", ")})`,
  );
}
const { logos: LOGOS, logosDir } = catalog;

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required env var: ${name}`);
  return value;
}

const r2Client = new S3Client({
  credentials: {
    accessKeyId: requireEnv("R2_ACCESS_KEY_ID"),
    secretAccessKey: requireEnv("R2_SECRET_ACCESS_KEY"),
  },
  endpoint: `https://${requireEnv("CLOUDFLARE_ACCOUNT_ID")}.r2.cloudflarestorage.com`,
  region: "auto",
});
const r2Bucket = catalog.bucket;

const cfAccountId = requireEnv("CLOUDFLARE_ACCOUNT_ID");
const cfApiToken = requireEnv("CLOUDFLARE_API_TOKEN");
const d1DatabaseId = requireEnv("D1_DATABASE_ID");

interface D1ApiResponse<T> {
  success: boolean;
  errors: { code: number; message: string }[];
  result: { results: T[] }[];
}

async function d1Query<T>(sql: string, params: unknown[] = []): Promise<T[]> {
  const res = await fetch(
    `https://api.cloudflare.com/client/v4/accounts/${cfAccountId}/d1/database/${d1DatabaseId}/query`,
    {
      body: JSON.stringify({ sql, params }),
      headers: {
        Authorization: `Bearer ${cfApiToken}`,
        "Content-Type": "application/json",
      },
      method: "POST",
    },
  );

  const body = (await res.json()) as D1ApiResponse<T>;
  if (!res.ok || !body.success) {
    const message =
      body.errors?.map((error) => error.message).join(", ") || res.statusText;
    throw new Error(`D1 query failed: ${message}`);
  }

  return body.result[0]?.results ?? [];
}

interface LogoMetadataRow {
  r2_key: string;
  name: string | null;
  industry: string | null;
  founded: number | null;
  description: string | null;
  fun_fact: string | null;
  git_link: string | null;
  aspect: number | null;
}

// The ETag of a single-part upload is the quoted MD5 of its content.
async function getR2ETag(key: string): Promise<string | undefined> {
  try {
    const head = await r2Client.send(
      new HeadObjectCommand({ Bucket: r2Bucket, Key: key }),
    );
    return head.ETag;
  } catch (error) {
    if (
      error instanceof Error &&
      "$metadata" in error &&
      (error as { $metadata?: { httpStatusCode?: number } }).$metadata
        ?.httpStatusCode === 404
    ) {
      return undefined;
    }
    if (error instanceof Error && error.name === "NotFound") return undefined;
    throw error;
  }
}

function toETag(body: string): string {
  return `"${createHash("md5").update(body).digest("hex")}"`;
}

// Public-facing R2 keys are random so the SVG's filename never gives away
// the logo's name (the game would otherwise be visible in the network tab).
function generateR2Key(): string {
  return `${randomBytes(8).toString("hex")}.svg`;
}

// preset-default keeps the viewBox, which logos need to scale to any size.
function optimizeSvg(svg: string): string {
  return optimize(svg, { multipass: true, plugins: ["preset-default"] }).data;
}

async function uploadToR2(key: string, svg: string): Promise<void> {
  await r2Client.send(
    new PutObjectCommand({
      Body: svg,
      Bucket: r2Bucket,
      ContentType: "image/svg+xml",
      Key: key,
    }),
  );
}

// Updates the row in place: progress.logo_id and day_order must survive.
async function replaceR2Key(oldKey: string, newKey: string): Promise<void> {
  await d1Query(
    "UPDATE logo_metadata SET r2_key = ?, updated_at = CURRENT_TIMESTAMP WHERE brand = ? AND r2_key = ?",
    [newKey, brandId, oldKey],
  );
}

function metadataMatches(existing: LogoMetadataRow, logo: Logo): boolean {
  return (
    existing.name === logo.name &&
    existing.industry === logo.industry &&
    existing.founded === logo.founded &&
    existing.description === logo.description &&
    existing.fun_fact === logo.funFact &&
    existing.git_link === logo.gitLink &&
    existing.aspect === logo.aspect
  );
}

async function upsertMetadata(r2Key: string, logo: Logo): Promise<void> {
  await d1Query(
    `INSERT INTO logo_metadata (brand, r2_key, name, industry, founded, description, fun_fact, git_link, aspect, day_order)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, (SELECT COALESCE(MAX(day_order), 0) + 1 FROM logo_metadata WHERE brand = ?))
     ON CONFLICT(brand, r2_key) DO UPDATE SET
       name = excluded.name,
       industry = excluded.industry,
       founded = excluded.founded,
       description = excluded.description,
       fun_fact = excluded.fun_fact,
       git_link = excluded.git_link,
       aspect = excluded.aspect,
       updated_at = CURRENT_TIMESTAMP`,
    [
      brandId,
      r2Key,
      logo.name,
      logo.industry,
      logo.founded,
      logo.description,
      logo.funFact,
      logo.gitLink,
      logo.aspect,
      brandId,
    ],
  );
}

// Runs on the whole catalog before any upload, so a bad file stops the sync
// without leaving it half done.
async function assertNoWhiteBackground(): Promise<void> {
  const offenders: string[] = [];
  for (const logo of LOGOS) {
    const file = basename(logo.icon);
    const svg = optimizeSvg(readFileSync(join(logosDir, file), "utf8"));
    if (await hasWhiteBackground(svg)) offenders.push(file);
  }
  if (offenders.length > 0) {
    throw new Error(
      `White background in ${offenders.join(", ")} (${logosDir}). Remove it from the SVG, then run the sync again.`,
    );
  }
}

async function main() {
  await assertNoWhiteBackground();

  console.log(
    `Syncing ${LOGOS.length} ${brandId} logos to bucket ${r2Bucket}…`,
  );

  const existingRows = await d1Query<LogoMetadataRow>(
    "SELECT r2_key, name, industry, founded, description, fun_fact, git_link, aspect FROM logo_metadata WHERE brand = ?",
    [brandId],
  );
  const existingByName = new Map(existingRows.map((row) => [row.name, row]));

  let uploaded = 0;
  let replaced = 0;
  let uploadSkipped = 0;
  let inserted = 0;
  let updated = 0;
  let unchanged = 0;
  let originalBytesTotal = 0;
  let optimizedBytesTotal = 0;

  for (const logo of LOGOS) {
    const existing = existingByName.get(logo.name);
    const file = basename(logo.icon);
    const original = readFileSync(join(logosDir, file), "utf8");
    const optimized = optimizeSvg(original);

    let r2Key = existing?.r2_key ?? generateR2Key();
    const remoteETag = await getR2ETag(r2Key);

    if (remoteETag === toETag(optimized)) {
      uploadSkipped++;
    } else {
      const previousKey = remoteETag === undefined ? undefined : r2Key;
      if (previousKey) r2Key = generateR2Key();

      await uploadToR2(r2Key, optimized);
      const originalBytes = Buffer.byteLength(original, "utf-8");
      const optimizedBytes = Buffer.byteLength(optimized, "utf-8");
      uploaded++;
      originalBytesTotal += originalBytes;
      optimizedBytesTotal += optimizedBytes;
      const savedPct = (100 * (1 - optimizedBytes / originalBytes)).toFixed(0);
      console.log(
        `  uploaded ${file} → ${r2Key} (${originalBytes}B → ${optimizedBytes}B, -${savedPct}%)`,
      );

      if (existing && previousKey) {
        await replaceR2Key(previousKey, r2Key);
        replaced++;
        console.log(`  replaced ${previousKey} with ${r2Key} for ${logo.name}`);
      }
    }

    if (!existing) {
      await upsertMetadata(r2Key, logo);
      inserted++;
      console.log(`  inserted metadata for ${logo.name} (${r2Key})`);
    } else if (!metadataMatches(existing, logo)) {
      await upsertMetadata(r2Key, logo);
      updated++;
      console.log(`  updated metadata for ${logo.name}`);
    } else {
      unchanged++;
    }
  }

  console.log("\nDone.");
  console.log(
    `R2: ${uploaded} uploaded (${replaced} replacing a changed file), ${uploadSkipped} unchanged.`,
  );
  if (uploaded > 0) {
    const savedPct = (
      100 *
      (1 - optimizedBytesTotal / originalBytesTotal)
    ).toFixed(1);
    console.log(
      `SVGO: ${originalBytesTotal}B → ${optimizedBytesTotal}B (-${savedPct}%)`,
    );
  }
  console.log(
    `D1: ${inserted} inserted, ${updated} updated, ${unchanged} unchanged.`,
  );
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
