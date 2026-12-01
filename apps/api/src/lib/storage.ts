import { DeleteObjectsCommand, GetObjectCommand, HeadObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { env } from "./env";

/**
 * Private file storage in Cloudflare R2 (S3-compatible). Nothing is public: the browser uploads and
 * downloads through short-lived signed links, handed out only after Zing Planner has checked access.
 */

const UPLOAD_LINK_SECONDS = 15 * 60;
/** Download links: long enough to open the file, short enough that a forwarded link soon stops working. */
export const DOWNLOAD_LINK_SECONDS = 10 * 60;

export interface Storage {
  uploadUrl(key: string, mime: string): Promise<string>;
  downloadUrl(key: string, opts: { name: string; mime: string; inline: boolean }): Promise<string>;
  /** Size in bytes, or null when nothing was uploaded there. */
  size(key: string): Promise<number | null>;
  /** The file's bytes (Zing reading a file). */
  read(key: string): Promise<Buffer>;
  remove(keys: string[]): Promise<void>;
}

/** "Q3 report.pdf" → a Content-Disposition that keeps the name, non-English characters included. */
export function contentDisposition(name: string, inline: boolean) {
  const ascii = name.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  return `${inline ? "inline" : "attachment"}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}

function r2Storage(cfg: { accountId: string; accessKeyId: string; secretAccessKey: string; bucket: string }): Storage {
  const s3 = new S3Client({
    region: "auto",
    endpoint: `https://${cfg.accountId}.r2.cloudflarestorage.com`,
    credentials: { accessKeyId: cfg.accessKeyId, secretAccessKey: cfg.secretAccessKey },
  });
  const Bucket = cfg.bucket;
  return {
    uploadUrl: (key, mime) => getSignedUrl(s3, new PutObjectCommand({ Bucket, Key: key, ContentType: mime }), { expiresIn: UPLOAD_LINK_SECONDS }),
    downloadUrl: (key, { name, mime, inline }) =>
      getSignedUrl(
        s3,
        new GetObjectCommand({ Bucket, Key: key, ResponseContentDisposition: contentDisposition(name, inline), ResponseContentType: mime || "application/octet-stream" }),
        { expiresIn: DOWNLOAD_LINK_SECONDS },
      ),
    async size(key) {
      try {
        return (await s3.send(new HeadObjectCommand({ Bucket, Key: key }))).ContentLength ?? 0;
      } catch (err) {
        if ((err as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode === 404) return null;
        throw err;
      }
    },
    async read(key) {
      const object = await s3.send(new GetObjectCommand({ Bucket, Key: key }));
      return Buffer.from(await object.Body!.transformToByteArray());
    },
    async remove(keys) {
      for (let i = 0; i < keys.length; i += 1000) {
        const batch = keys.slice(i, i + 1000);
        if (batch.length) await s3.send(new DeleteObjectsCommand({ Bucket, Delete: { Objects: batch.map((Key) => ({ Key })), Quiet: true } }));
      }
    },
  };
}

let override: Storage | null | undefined;
let client: Storage | null = null;

/** The configured storage, or null when R2 isn't set up (the Files column is then unavailable). */
export function getStorage(): Storage | null {
  if (override !== undefined) return override;
  const { accountId, accessKeyId, secretAccessKey, bucket } = env.r2;
  if (!accountId || !accessKeyId || !secretAccessKey || !bucket) return null;
  client ??= r2Storage({ accountId, accessKeyId, secretAccessKey, bucket });
  return client;
}

/** Tests: an in-memory fake (or null for "not configured"). */
export function setStorageForTests(fake: Storage | null | undefined) {
  override = fake;
}
