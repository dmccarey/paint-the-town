import { promises as fs } from "fs";
import path from "path";
import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import type { CreateDoodlePayload, Doodle } from "./types";
import { getSeedDoodles } from "./seedDoodles";

const DATA_DIR = path.join(process.cwd(), "data");
const DATA_FILE = path.join(DATA_DIR, "doodles.json");
const S3_INDEX_KEY = "doodles/index.json";
const MAX_DOODLES = 120;

let s3Client: S3Client | null = null;

function getS3Config(): {
  bucket: string;
  region: string;
  cloudfrontUrl: string;
} | null {
  const bucket = process.env.S3_BUCKET?.trim();
  if (!bucket) return null;
  const region = process.env.AWS_REGION?.trim() || "us-east-1";
  const cloudfrontUrl = (process.env.CLOUDFRONT_URL?.trim() || "").replace(
    /\/+$/,
    ""
  );
  return { bucket, region, cloudfrontUrl };
}

function getS3Client(region: string): S3Client {
  if (!s3Client) {
    s3Client = new S3Client({ region });
  }
  return s3Client;
}

function parseRasterDataUrl(
  dataUrl: string
): { mimeType: string; ext: string; buffer: Buffer } | null {
  const match = dataUrl.match(/^data:(image\/(png|jpeg|webp));base64,(.+)$/);
  if (!match) return null;
  const mimeType = match[1];
  const ext = match[2] === "jpeg" ? "jpg" : match[2];
  return { mimeType, ext, buffer: Buffer.from(match[3], "base64") };
}

// ---------------- S3 + CLOUDFRONT BACKEND ----------------

async function readS3Index(bucket: string, region: string): Promise<Doodle[]> {
  const client = getS3Client(region);
  try {
    const res = await client.send(
      new GetObjectCommand({ Bucket: bucket, Key: S3_INDEX_KEY })
    );
    const text = await res.Body?.transformToString("utf-8");
    if (text) {
      const parsed = JSON.parse(text);
      if (Array.isArray(parsed)) {
        return parsed as Doodle[];
      }
    }
  } catch (err: unknown) {
    const code =
      (err as { name?: string; Code?: string })?.name ||
      (err as { Code?: string })?.Code;
    if (code !== "NoSuchKey" && code !== "NotFound") {
      throw err;
    }
  }

  // First run: seed S3 index with starter doodles
  const seeds = getSeedDoodles();
  await writeS3Index(bucket, region, seeds);
  return seeds;
}

async function writeS3Index(
  bucket: string,
  region: string,
  doodles: Doodle[]
): Promise<void> {
  const client = getS3Client(region);
  await client.send(
    new PutObjectCommand({
      Bucket: bucket,
      Key: S3_INDEX_KEY,
      Body: JSON.stringify(doodles),
      ContentType: "application/json",
      CacheControl: "no-cache, no-store, must-revalidate",
    })
  );
}

// ---------------- LOCAL FALLBACK BACKEND ----------------

let memoryStore: Doodle[] | null = null;

async function ensureLocalLoaded(): Promise<Doodle[]> {
  if (memoryStore !== null) return memoryStore;
  try {
    const raw = await fs.readFile(DATA_FILE, "utf-8");
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length > 0) {
      memoryStore = parsed;
      return memoryStore;
    }
  } catch {
    // initialize with seed doodles
  }
  memoryStore = getSeedDoodles();
  await persistLocal(memoryStore);
  return memoryStore;
}

async function persistLocal(doodles: Doodle[]): Promise<void> {
  try {
    await fs.mkdir(DATA_DIR, { recursive: true });
    await fs.writeFile(DATA_FILE, JSON.stringify(doodles, null, 2), "utf-8");
  } catch {
    // Graceful fallback to in-memory storage if filesystem is read-only
  }
}

// ---------------- PUBLIC STORE API ----------------

export async function listDoodles(): Promise<Doodle[]> {
  const s3 = getS3Config();
  if (s3) {
    return readS3Index(s3.bucket, s3.region);
  }
  const doodles = await ensureLocalLoaded();
  return [...doodles];
}

export async function addDoodle(payload: CreateDoodlePayload): Promise<Doodle> {
  const id = `doodle-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const s3 = getS3Config();

  let imageUrl = payload.imageDataUrl;

  if (s3) {
    const parsed = parseRasterDataUrl(payload.imageDataUrl);
    if (parsed) {
      const key = `doodles/${id}.${parsed.ext}`;
      const client = getS3Client(s3.region);
      await client.send(
        new PutObjectCommand({
          Bucket: s3.bucket,
          Key: key,
          Body: parsed.buffer,
          ContentType: parsed.mimeType,
          CacheControl: "public, max-age=31536000, immutable",
        })
      );
      imageUrl = s3.cloudfrontUrl
        ? `${s3.cloudfrontUrl}/${key}`
        : `https://${s3.bucket}.s3.${s3.region}.amazonaws.com/${key}`;
    }
  }

  const doodle: Doodle = {
    id,
    title: payload.title.trim().slice(0, 48) || "Untitled Doodle",
    artist: payload.artist.trim().slice(0, 32) || "Anonymous",
    imageDataUrl: imageUrl,
    animation: payload.animation,
    speed: Math.min(2.5, Math.max(0.4, Number(payload.speed) || 1)),
    scale: Math.min(1.8, Math.max(0.6, Number(payload.scale) || 1)),
    accentColor: payload.accentColor || "#38bdf8",
    createdAt: Date.now(),
    x: 0.2 + Math.random() * 0.6,
    y: 0.2 + Math.random() * 0.6,
    ...(payload.buildingId
      ? { buildingId: payload.buildingId.slice(0, 48) }
      : {}),
    ...(payload.buildingName
      ? { buildingName: payload.buildingName.trim().slice(0, 64) }
      : {}),
    ...(payload.surface ? { surface: payload.surface } : {}),
  };

  if (s3) {
    const current = await readS3Index(s3.bucket, s3.region);
    const next = [...current, doodle].slice(-MAX_DOODLES);
    await writeS3Index(s3.bucket, s3.region, next);
    return doodle;
  }

  const doodles = await ensureLocalLoaded();
  const next = [...doodles, doodle].slice(-MAX_DOODLES);
  memoryStore = next;
  await persistLocal(next);
  return doodle;
}

export async function deleteDoodle(id: string): Promise<boolean> {
  const s3 = getS3Config();
  if (s3) {
    const current = await readS3Index(s3.bucket, s3.region);
    const target = current.find((d) => d.id === id);
    if (!target) return false;

    const next = current.filter((d) => d.id !== id);
    await writeS3Index(s3.bucket, s3.region, next);

    // Best-effort cleanup of the PNG object in S3
    const keyMatch = target.imageDataUrl.match(/(doodles\/[^?#]+)$/);
    if (keyMatch) {
      const client = getS3Client(s3.region);
      await client
        .send(new DeleteObjectCommand({ Bucket: s3.bucket, Key: keyMatch[1] }))
        .catch(() => {});
    }
    return true;
  }

  const doodles = await ensureLocalLoaded();
  const next = doodles.filter((d) => d.id !== id);
  if (next.length === doodles.length) return false;
  memoryStore = next;
  await persistLocal(next);
  return true;
}

export async function resetDoodles(): Promise<Doodle[]> {
  const seeds = getSeedDoodles();
  const s3 = getS3Config();
  if (s3) {
    await writeS3Index(s3.bucket, s3.region, seeds);
    return [...seeds];
  }
  memoryStore = seeds;
  await persistLocal(seeds);
  return [...seeds];
}
