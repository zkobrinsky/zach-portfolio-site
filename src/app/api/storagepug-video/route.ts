// Streams the NDA'd StoragePug walkthrough from the private R2 bucket, only for a valid ?key=.
// Supports Range requests so the video can seek without downloading all of it.
import { getCloudflareContext } from "@opennextjs/cloudflare";
import { hasStoragepugAccess } from "@/lib/storagepug-access";

const OBJECT_KEY = "storagepug/walkthrough.mp4";

// just the slice of the R2 binding this route uses (the repo doesn't ship @cloudflare/workers-types)
type R2Range = { offset?: number; length?: number } | { suffix: number };
type R2ObjectBody = { size: number; httpEtag: string; range?: R2Range; body: ReadableStream };
type R2Bucket = { get(key: string, options: { range: Headers }): Promise<R2ObjectBody | null> };

const notFound = () => new Response(null, { status: 404 });

function videoResponse(body: ReadableStream, size: number, slice: { start: number; end: number } | null) {
  const headers = new Headers({
    "content-type": "video/mp4",
    "accept-ranges": "bytes",
    "cache-control": "private, no-store",
    "x-robots-tag": "noindex",
  });
  if (!slice) {
    headers.set("content-length", String(size));
    return new Response(body, { headers });
  }
  headers.set("content-length", String(slice.end - slice.start + 1));
  headers.set("content-range", `bytes ${slice.start}-${slice.end}/${size}`);
  return new Response(body, { status: 206, headers });
}

export async function GET(request: Request) {
  if (!hasStoragepugAccess(new URL(request.url).searchParams.get("key"))) return notFound();
  if (process.env.NODE_ENV === "development") return localVideo(request);

  const { env } = getCloudflareContext();
  const bucket = (env as unknown as { PRIVATE_BUCKET: R2Bucket }).PRIVATE_BUCKET;
  const object = await bucket.get(OBJECT_KEY, { range: request.headers });
  if (!object) return notFound();

  const range = request.headers.has("range") ? object.range : undefined;
  if (!range) return videoResponse(object.body, object.size, null);
  // R2 fills unused range fields with undefined, so check values rather than keys
  const suffix = "suffix" in range ? range.suffix : undefined;
  const { offset, length } = range as { offset?: number; length?: number };
  const start = suffix !== undefined ? object.size - suffix : (offset ?? 0);
  const end = suffix !== undefined ? object.size - 1 : start + (length ?? object.size - start) - 1;
  return videoResponse(object.body, object.size, { start, end });
}

// `next dev` has no R2 binding, so dev streams the local file named in .env.local instead
async function localVideo(request: Request) {
  const file = process.env.STORAGEPUG_VIDEO_FILE;
  if (!file) return notFound();
  const { createReadStream } = await import("node:fs");
  const { stat } = await import("node:fs/promises");
  const { Readable } = await import("node:stream");
  const { size } = await stat(file);

  const match = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get("range") ?? "");
  let slice: { start: number; end: number } | null = null;
  if (match && (match[1] || match[2])) {
    const start = match[1] ? Number(match[1]) : size - Number(match[2]);
    const end = match[1] && match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
    slice = { start, end };
  }
  const stream = createReadStream(file, slice ?? undefined);
  return videoResponse(Readable.toWeb(stream) as ReadableStream, size, slice);
}
