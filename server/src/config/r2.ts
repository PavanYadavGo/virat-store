import {
  S3Client,
  PutObjectCommand,
  DeleteObjectCommand,
} from "@aws-sdk/client-s3";
import { config, isR2Configured } from "./env.js";

let s3ClientInstance: S3Client | null = null;
let mockS3Client: any = null;

export const setMockR2Client = (client: any) => {
  mockS3Client = client;
};

export const getR2Client = (): S3Client => {
  if (mockS3Client) {
    return mockS3Client as S3Client;
  }

  if (!s3ClientInstance) {
    s3ClientInstance = new S3Client({
      region: "auto",
      endpoint: `https://${config.R2.ACCOUNT_ID}.r2.cloudflarestorage.com`,
      credentials: {
        accessKeyId: config.R2.ACCESS_KEY_ID,
        secretAccessKey: config.R2.SECRET_ACCESS_KEY,
      },
    });
  }

  return s3ClientInstance;
};

/**
 * Returns the list of explicitly configured storage public domains for Virat Store.
 * Prevents matching arbitrary untrusted r2.dev URLs while supporting domain migration.
 */
export const getRecognizedR2BaseUrls = (): string[] => {
  const urls: string[] = [];
  if (config.R2.PUBLIC_URL) {
    urls.push(config.R2.PUBLIC_URL);
  }
  if (Array.isArray(config.R2.ADDITIONAL_PUBLIC_URLS)) {
    for (const addUrl of config.R2.ADDITIONAL_PUBLIC_URLS) {
      if (addUrl && !urls.includes(addUrl)) {
        urls.push(addUrl);
      }
    }
  }
  return urls;
};

/**
 * Checks whether a URL is an object hosted on a recognized Cloudflare R2 public URL
 */
export const isR2Url = (urlStr: string): boolean => {
  if (!urlStr || typeof urlStr !== "string") return false;
  const recognizedBases = getRecognizedR2BaseUrls();
  if (recognizedBases.length === 0) return false;

  try {
    const target = new URL(urlStr);

    return recognizedBases.some((baseStr) => {
      try {
        const base = new URL(baseStr);
        if (target.origin.toLowerCase() !== base.origin.toLowerCase()) {
          return false;
        }
        const targetPath = target.pathname.replace(/\/+$/, "");
        const basePath = base.pathname.replace(/\/+$/, "");
        return targetPath.startsWith(basePath);
      } catch {
        return false;
      }
    });
  } catch {
    return false;
  }
};

/**
 * Extracts the storage object key (e.g. "videos/uuid.mp4") from a recognized R2 public URL
 */
export const getR2KeyFromUrl = (urlStr: string): string | null => {
  if (!urlStr || typeof urlStr !== "string") return null;
  const recognizedBases = getRecognizedR2BaseUrls();
  if (recognizedBases.length === 0) return null;

  try {
    const target = new URL(urlStr);

    for (const baseStr of recognizedBases) {
      try {
        const base = new URL(baseStr);
        if (target.origin.toLowerCase() === base.origin.toLowerCase()) {
          const targetPath = target.pathname.replace(/\/+$/, "");
          const basePath = base.pathname.replace(/\/+$/, "");
          if (targetPath.startsWith(basePath)) {
            let key = target.pathname.slice(basePath.length);
            if (key.startsWith("/")) key = key.slice(1);
            return decodeURIComponent(key) || null;
          }
        }
      } catch {
        continue;
      }
    }
    return null;
  } catch {
    return null;
  }
};

/**
 * Uploads a buffer directly to Cloudflare R2 and returns its permanent HTTPS URL
 */
export const uploadToR2 = async (
  buffer: Buffer,
  key: string,
  contentType: string
): Promise<string> => {
  if (!isR2Configured() && !mockS3Client) {
    throw new Error("Cloudflare R2 storage is not configured on the server.");
  }

  const client = getR2Client();
  await client.send(
    new PutObjectCommand({
      Bucket: config.R2.BUCKET_NAME,
      Key: key,
      Body: buffer,
      ContentType: contentType,
      CacheControl: "public, max-age=31536000, immutable",
    })
  );

  const cleanBase = config.R2.PUBLIC_URL.replace(/\/+$/, "");
  const cleanKey = key.replace(/^\/+/, "");
  return `${cleanBase}/${cleanKey}`;
};

/**
 * Safely deletes an object from Cloudflare R2 with up to 3 attempts and exponential backoff.
 * Does not throw on final failure; logs the error with object key and returns boolean.
 */
export const deleteFromR2 = async (keyOrUrl: string): Promise<boolean> => {
  if (!keyOrUrl || typeof keyOrUrl !== "string") return false;

  let key = keyOrUrl;
  if (keyOrUrl.startsWith("http://") || keyOrUrl.startsWith("https://")) {
    const extracted = getR2KeyFromUrl(keyOrUrl);
    if (!extracted) {
      // External or non-R2 URL; do not attempt deletion
      return false;
    }
    key = extracted;
  }

  // Defense-in-depth: block path traversal or deletion outside authorized media folders
  if (key.includes("..") || (!key.startsWith("videos/") && !key.startsWith("posters/"))) {
    console.warn(
      `[R2 SAFETY WARNING] Blocked deletion attempt on invalid or unauthorized key: "${key}"`
    );
    return false;
  }

  if (!isR2Configured() && !mockS3Client) {
    console.warn(`[R2 WARNING] Cannot delete object "${key}": R2 is not configured.`);
    return false;
  }

  const maxAttempts = 3;
  let lastError: any = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const client = getR2Client();
      await client.send(
        new DeleteObjectCommand({
          Bucket: config.R2.BUCKET_NAME,
          Key: key,
        })
      );
      console.log(`[R2 SUCCESS] Deleted object from R2: ${key} (attempt ${attempt})`);
      return true;
    } catch (error: any) {
      lastError = error;
      if (attempt < maxAttempts) {
        const backoffMs = attempt * 500; // 500ms, 1000ms
        console.warn(
          `[R2 DELETION RETRY] Attempt ${attempt} failed for key "${key}": ${
            error?.message || error
          }. Retrying in ${backoffMs}ms...`
        );
        await new Promise((resolve) => setTimeout(resolve, backoffMs));
      }
    }
  }

  console.error(
    `[R2 DELETION WARNING] All ${maxAttempts} deletion attempts failed for object "${key}" from R2:`,
    lastError?.message || lastError
  );
  return false;
};
