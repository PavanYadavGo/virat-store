process.env.NODE_ENV = "test";

import { describe, it, before, after, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import jwt from "jsonwebtoken";
import { config } from "../src/config/env.js";
import {
  disconnectDB,
  _setFallbackActiveForTesting,
} from "../src/config/db.js";
import {
  memoryStore,
  resetMemoryStoreForTesting,
} from "../src/config/memoryStore.js";
import {
  isR2Url,
  getR2KeyFromUrl,
  deleteFromR2,
  setMockR2Client,
} from "../src/config/r2.js";
import {
  detectFileSignature,
  MAX_POSTER_SIZE,
} from "../src/controllers/mediaController.js";
import {
  isMediaReferencedElsewhere,
  safeCleanupR2Media,
} from "../src/controllers/actionVideoController.js";
import { app } from "../src/index.js";

// Helper to construct fake multipart/form-data payload in memory
const createMultipartFormData = (
  boundary: string,
  fieldName: string,
  filename: string,
  contentType: string,
  fileContent: Buffer
): Buffer => {
  const head = Buffer.from(
    `--${boundary}\r\nContent-Disposition: form-data; name="${fieldName}"; filename="${filename}"\r\nContent-Type: ${contentType}\r\n\r\n`
  );
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`);
  return Buffer.concat([head, fileContent, tail]);
};

describe("Cloudflare R2 Media Storage & Safe Deletion Suite", () => {
  let server: http.Server;
  let baseUrl: string;
  let adminToken: string;
  let nonAdminToken: string;

  // Track S3 mock commands
  const s3Calls: { command: string; input: any }[] = [];

  const mockS3Client = {
    send: async (command: any) => {
      const commandName = command.constructor.name;
      s3Calls.push({ command: commandName, input: command.input });
      return { $metadata: { httpStatusCode: 200 } };
    },
  };

  before(async () => {
    _setFallbackActiveForTesting(true);
    process.env.BACKEND_FEATURES_ENABLED = "true";

    // Set R2 test config
    config.R2.ACCOUNT_ID = "test-account-id";
    config.R2.ACCESS_KEY_ID = "test-access-key";
    config.R2.SECRET_ACCESS_KEY = "test-secret-key";
    config.R2.BUCKET_NAME = "virat-test-media";
    config.R2.PUBLIC_URL = "https://pub-testing123.r2.dev";

    // Inject mock S3 client
    setMockR2Client(mockS3Client);

    if (memoryStore.admins.length === 0) {
      memoryStore.admins.push({
        email: config.INITIAL_ADMIN_EMAIL.toLowerCase(),
        passwordHash: "dummy-hash",
        name: "Store Administrator",
        role: "admin",
        createdAt: new Date(),
        updatedAt: new Date(),
      });
    }

    adminToken = jwt.sign(
      { email: config.INITIAL_ADMIN_EMAIL.toLowerCase(), role: "admin" },
      config.JWT_SECRET,
      { expiresIn: "1h" }
    );
    nonAdminToken = jwt.sign(
      { email: "customer@example.com", role: "customer" },
      config.JWT_SECRET,
      { expiresIn: "1h" }
    );

    await new Promise<void>((resolve, reject) => {
      server = app.listen(0, "127.0.0.1", () => {
        const addr = server.address() as any;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
      server.on("error", reject);
    });
  });

  after(async () => {
    setMockR2Client(null);
    await disconnectDB();
    _setFallbackActiveForTesting(false);
    if (server && server.listening) {
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
      });
    }
  });

  beforeEach(() => {
    resetMemoryStoreForTesting();
    s3Calls.length = 0;
  });

  afterEach(() => {
    resetMemoryStoreForTesting();
    s3Calls.length = 0;
  });

  // ==========================================
  // 1. FILE SIGNATURE & MAGIC BYTES VALIDATION
  // ==========================================
  it("accurately detects valid binary file signatures and rejects executables / text", () => {
    // 1. MP4 file header (....ftypmp41)
    const mp4Buffer = Buffer.alloc(32);
    mp4Buffer.writeUInt32BE(32, 0);
    mp4Buffer.write("ftyp", 4, "ascii");
    mp4Buffer.write("mp41", 8, "ascii");
    const mp4Result = detectFileSignature(mp4Buffer);
    assert.equal(mp4Result?.mimeType, "video/mp4");
    assert.equal(mp4Result?.category, "video");
    assert.equal(mp4Result?.extension, "mp4");

    // 2. WebM container header (1A 45 DF A3)
    const webmBuffer = Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]);
    const webmResult = detectFileSignature(webmBuffer);
    assert.equal(webmResult?.mimeType, "video/webm");
    assert.equal(webmResult?.category, "video");
    assert.equal(webmResult?.extension, "webm");

    // 3. JPEG SOI (FF D8 FF)
    const jpegBuffer = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]);
    const jpegResult = detectFileSignature(jpegBuffer);
    assert.equal(jpegResult?.mimeType, "image/jpeg");
    assert.equal(jpegResult?.category, "poster");
    assert.equal(jpegResult?.extension, "jpg");

    // 4. PNG header (89 50 4E 47 0D 0A 1A 0A)
    const pngBuffer = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
    const pngResult = detectFileSignature(pngBuffer);
    assert.equal(pngResult?.mimeType, "image/png");
    assert.equal(pngResult?.category, "poster");
    assert.equal(pngResult?.extension, "png");

    // 5. WebP header (RIFF....WEBP)
    const webpBuffer = Buffer.alloc(16);
    webpBuffer.write("RIFF", 0, "ascii");
    webpBuffer.writeUInt32LE(16, 4);
    webpBuffer.write("WEBP", 8, "ascii");
    const webpResult = detectFileSignature(webpBuffer);
    assert.equal(webpResult?.mimeType, "image/webp");
    assert.equal(webpResult?.category, "poster");
    assert.equal(webpResult?.extension, "webp");

    // 6. Text / HTML / Shell script disguised as mp4
    const fakeBuffer = Buffer.from("<html><head><script>alert(1)</script></head></html>");
    assert.equal(detectFileSignature(fakeBuffer), null);

    // 7. Windows PE Executable (MZ)
    const exeBuffer = Buffer.from([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00, 0x00, 0x00, 0x04, 0x00, 0x00, 0x00]);
    assert.equal(detectFileSignature(exeBuffer), null);
  });

  // ==========================================
  // 2. R2 URL & OBJECT KEY PARSING
  // ==========================================
  it("correctly identifies R2 URLs vs external and root-relative paths", () => {
    // Valid R2 URLs
    const r2VideoUrl = "https://pub-testing123.r2.dev/videos/abc-123.mp4";
    const r2PosterUrl = "https://pub-testing123.r2.dev/posters/xyz-999.webp";
    assert.equal(isR2Url(r2VideoUrl), true);
    assert.equal(isR2Url(r2PosterUrl), true);
    assert.equal(getR2KeyFromUrl(r2VideoUrl), "videos/abc-123.mp4");
    assert.equal(getR2KeyFromUrl(r2PosterUrl), "posters/xyz-999.webp");

    // Domain migration test: additional recognized domain (e.g. media.viratsports.in)
    config.R2.ADDITIONAL_PUBLIC_URLS = ["https://media.viratsports.in"];
    const customDomainVideo = "https://media.viratsports.in/videos/custom-domain.mp4";
    assert.equal(isR2Url(customDomainVideo), true);
    assert.equal(getR2KeyFromUrl(customDomainVideo), "videos/custom-domain.mp4");

    // Unrecognized arbitrary domain must NOT match
    assert.equal(isR2Url("https://pub-otherrandombucket.r2.dev/videos/hacker.mp4"), false);
    assert.equal(getR2KeyFromUrl("https://pub-otherrandombucket.r2.dev/videos/hacker.mp4"), null);

    // External and root-relative URLs must NOT be classified as R2
    assert.equal(isR2Url("/videos/seeitinaction1.mp4"), false);
    assert.equal(isR2Url("/images/action/poster-1.webp"), false);
    assert.equal(isR2Url("https://www.instagram.com/reel/C3abc"), false);
    assert.equal(isR2Url("https://youtube.com/watch?v=12345"), false);
    assert.equal(getR2KeyFromUrl("/videos/seeitinaction1.mp4"), null);
  });

  // ==========================================
  // 3. ADMIN AUTHENTICATION ON UPLOAD ROUTE
  // ==========================================
  it("strictly enforces requireAdmin on POST /api/admin/media/upload", async () => {
    const boundary = "---------------------------boundary123";
    const body = createMultipartFormData(
      boundary,
      "file",
      "test.mp4",
      "video/mp4",
      Buffer.from("dummy")
    );

    // 1. No token -> 401
    const unauthRes = await fetch(`${baseUrl}/api/admin/media/upload`, {
      method: "POST",
      headers: { "Content-Type": `multipart/form-data; boundary=${boundary}` },
      body,
    });
    assert.equal(unauthRes.status, 401);

    // 2. Non-admin token -> 403
    const forbiddenRes = await fetch(`${baseUrl}/api/admin/media/upload`, {
      method: "POST",
      headers: {
        "Content-Type": `multipart/form-data; boundary=${boundary}`,
        Authorization: `Bearer ${nonAdminToken}`,
      },
      body,
    });
    assert.equal(forbiddenRes.status, 403);
  });

  // ==========================================
  // 4. UPLOAD VALIDATION & STORAGE EXECUTION
  // ==========================================
  it("rejects spoofed file signatures with HTTP 400", async () => {
    const boundary = "---------------------------boundary456";
    // Disguised plain text file with .mp4 extension
    const spoofedContent = Buffer.from("echo 'malicious script'");
    const body = createMultipartFormData(
      boundary,
      "file",
      "exploit.mp4",
      "video/mp4",
      spoofedContent
    );

    const res = await fetch(`${baseUrl}/api/admin/media/upload`, {
      method: "POST",
      headers: {
        "Content-Type": `multipart/form-data; boundary=${boundary}`,
        Authorization: `Bearer ${adminToken}`,
      },
      body,
    });

    assert.equal(res.status, 400);
    const json: any = await res.json();
    assert.equal(json.code, "INVALID_FILE_SIGNATURE");
  });

  it("rejects poster images exceeding the 5 MB limit with HTTP 400", async () => {
    const boundary = "---------------------------boundary789";
    // Construct oversized JPEG buffer (6 MB)
    const largeJpeg = Buffer.alloc(MAX_POSTER_SIZE + 1024);
    largeJpeg[0] = 0xff;
    largeJpeg[1] = 0xd8;
    largeJpeg[2] = 0xff;
    largeJpeg[3] = 0xe0;

    const body = createMultipartFormData(
      boundary,
      "file",
      "huge.jpg",
      "image/jpeg",
      largeJpeg
    );

    const res = await fetch(`${baseUrl}/api/admin/media/upload`, {
      method: "POST",
      headers: {
        "Content-Type": `multipart/form-data; boundary=${boundary}`,
        Authorization: `Bearer ${adminToken}`,
      },
      body,
    });

    assert.equal(res.status, 400);
    const json: any = await res.json();
    assert.equal(json.code, "POSTER_TOO_LARGE");
  });

  it("successfully uploads valid video and poster to Cloudflare R2", async () => {
    const boundary = "---------------------------boundaryVideoOk";
    // Valid MP4 buffer
    const validMp4 = Buffer.alloc(64);
    validMp4.writeUInt32BE(64, 0);
    validMp4.write("ftyp", 4, "ascii");
    validMp4.write("mp41", 8, "ascii");

    const body = createMultipartFormData(
      boundary,
      "file",
      "matchday.mp4",
      "video/mp4",
      validMp4
    );

    const res = await fetch(`${baseUrl}/api/admin/media/upload`, {
      method: "POST",
      headers: {
        "Content-Type": `multipart/form-data; boundary=${boundary}`,
        Authorization: `Bearer ${adminToken}`,
      },
      body,
    });

    assert.equal(res.status, 200);
    const json: any = await res.json();
    assert.equal(json.success, true);
    assert.equal(json.data.category, "video");
    assert.equal(json.data.mimeType, "video/mp4");
    assert.ok(json.data.url.startsWith("https://pub-testing123.r2.dev/videos/"));
    assert.ok(json.data.url.endsWith(".mp4"));

    // Verify S3 client was called with PutObjectCommand
    assert.equal(s3Calls.length, 1);
    assert.equal(s3Calls[0].command, "PutObjectCommand");
    assert.equal(s3Calls[0].input.Bucket, "virat-test-media");
    assert.equal(s3Calls[0].input.ContentType, "video/mp4");
    assert.equal(s3Calls[0].input.CacheControl, "public, max-age=31536000, immutable");
  });

  // ==========================================
  // 5. SAFE MEDIA DELETION & ORPHAN CLEANUP
  // ==========================================
  it("cleans up replaced R2 media when updating an action video", async () => {
    // Existing video with R2 URL in memory store
    const r2OldVideoUrl = "https://pub-testing123.r2.dev/videos/old-video-111.mp4";
    memoryStore.actionVideos[0].videoUrl = r2OldVideoUrl;

    const targetId = memoryStore.actionVideos[0].id;
    const newVideoUrl = "https://pub-testing123.r2.dev/videos/new-video-222.mp4";

    const res = await fetch(`${baseUrl}/api/admin/action-videos/${targetId}`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ videoUrl: newVideoUrl }),
    });

    assert.equal(res.status, 200);
    // Give async cleanup a short tick
    await new Promise((r) => setTimeout(r, 50));

    // Verify DeleteObjectCommand was issued for the old R2 object
    const deleteCalls = s3Calls.filter((c) => c.command === "DeleteObjectCommand");
    assert.equal(deleteCalls.length, 1);
    assert.equal(deleteCalls[0].input.Bucket, "virat-test-media");
    assert.equal(deleteCalls[0].input.Key, "videos/old-video-111.mp4");
  });

  it("never deletes media still referenced by another video record", async () => {
    const sharedR2Url = "https://pub-testing123.r2.dev/videos/shared-clip.mp4";
    // Set two videos in memoryStore to share the same video URL
    memoryStore.actionVideos[0].videoUrl = sharedR2Url;
    memoryStore.actionVideos[1].videoUrl = sharedR2Url;

    // Check cross-reference helper
    const isReferenced = await isMediaReferencedElsewhere(sharedR2Url, memoryStore.actionVideos[0].id);
    assert.equal(isReferenced, true);

    // Call safe cleanup on video 0
    await safeCleanupR2Media(sharedR2Url, memoryStore.actionVideos[0].id);

    // Must NOT call DeleteObjectCommand because video 1 still references it!
    const deleteCalls = s3Calls.filter((c) => c.command === "DeleteObjectCommand");
    assert.equal(deleteCalls.length, 0);
  });

  it("never deletes local root-relative paths or external third-party URLs", async () => {
    // Test local root-relative path
    await safeCleanupR2Media("/videos/seeitinaction1.mp4");
    // Test external URL
    await safeCleanupR2Media("https://www.instagram.com/reel/xyz123");

    // S3 client should never be invoked
    assert.equal(s3Calls.length, 0);
  });

  it("cleans up R2 media when an action video is deleted", async () => {
    const r2VideoToDelete = "https://pub-testing123.r2.dev/videos/delete-me.mp4";
    const r2PosterToDelete = "https://pub-testing123.r2.dev/posters/delete-poster.jpg";

    memoryStore.actionVideos[0].videoUrl = r2VideoToDelete;
    memoryStore.actionVideos[0].posterUrl = r2PosterToDelete;

    const targetId = memoryStore.actionVideos[0].id;

    const res = await fetch(`${baseUrl}/api/admin/action-videos/${targetId}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${adminToken}` },
    });

    assert.equal(res.status, 200);
    await new Promise((r) => setTimeout(r, 50));

    // Both video and poster should be deleted from R2
    const deleteCalls = s3Calls.filter((c) => c.command === "DeleteObjectCommand");
    assert.equal(deleteCalls.length, 2);
    const deletedKeys = deleteCalls.map((c) => c.input.Key);
    assert.ok(deletedKeys.includes("videos/delete-me.mp4"));
    assert.ok(deletedKeys.includes("posters/delete-poster.jpg"));
  });

  it("retries deletion up to 3 times on transient failure and succeeds on retry", async () => {
    let callCount = 0;
    const retryMockClient = {
      send: async () => {
        callCount++;
        if (callCount < 2) {
          throw new Error("Temporary S3 network 503 error");
        }
        return { $metadata: { httpStatusCode: 200 } };
      },
    };

    setMockR2Client(retryMockClient);

    const success = await deleteFromR2("https://pub-testing123.r2.dev/videos/retry-test.mp4");
    assert.equal(success, true);
    assert.equal(callCount, 2);

    // Restore standard mock client
    setMockR2Client(mockS3Client);
  });

  it("safely handles 3 failed deletion attempts without throwing an unhandled exception", async () => {
    let callCount = 0;
    const failingMockClient = {
      send: async () => {
        callCount++;
        throw new Error("Persistent storage downtime");
      },
    };

    setMockR2Client(failingMockClient);

    const success = await deleteFromR2("https://pub-testing123.r2.dev/videos/fail-test.mp4");
    assert.equal(success, false);
    assert.equal(callCount, 3);

    // Restore standard mock client
    setMockR2Client(mockS3Client);
  });

  it("handles failed R2 upload gracefully without crashing", async () => {
    const errorMockClient = {
      send: async () => {
        throw new Error("S3 Upload Network Timeout");
      },
    };
    setMockR2Client(errorMockClient);

    const boundary = "---------------------------boundaryErr";
    const validMp4 = Buffer.alloc(32);
    validMp4.writeUInt32BE(32, 0);
    validMp4.write("ftyp", 4, "ascii");

    const body = createMultipartFormData(
      boundary,
      "file",
      "fail.mp4",
      "video/mp4",
      validMp4
    );

    const res = await fetch(`${baseUrl}/api/admin/media/upload`, {
      method: "POST",
      headers: {
        "Content-Type": `multipart/form-data; boundary=${boundary}`,
        Authorization: `Bearer ${adminToken}`,
      },
      body,
    });

    assert.equal(res.status, 500);
    const json: any = await res.json();
    assert.equal(json.success, false);
    assert.equal(json.code, "UPLOAD_FAILED");

    // Restore standard mock client
    setMockR2Client(mockS3Client);
  });

  it("never deletes old R2 media if database update fails validation", async () => {
    const oldR2Url = "https://pub-testing123.r2.dev/videos/keep-me-on-failure.mp4";
    memoryStore.actionVideos[0].videoUrl = oldR2Url;

    const targetId = memoryStore.actionVideos[0].id;

    // Send invalid update (e.g. invalid platform / invalid media URL scheme)
    const res = await fetch(`${baseUrl}/api/admin/action-videos/${targetId}`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        videoUrl: "javascript:alert(1)", // Invalid scheme
      }),
    });

    assert.equal(res.status, 400);

    // Ensure no DeleteObjectCommand was issued
    const deleteCalls = s3Calls.filter((c) => c.command === "DeleteObjectCommand");
    assert.equal(deleteCalls.length, 0);
  });

  it("defense-in-depth: blocks deletion of keys outside videos/ and posters/ or containing path traversal", async () => {
    // Attempt deletion of unauthorized folder key
    const successRoot = await deleteFromR2("secrets/passwords.txt");
    assert.equal(successRoot, false);

    // Attempt deletion with path traversal
    const successTraversal = await deleteFromR2("videos/../../root-file.txt");
    assert.equal(successTraversal, false);

    // Attempt deletion of external recognized domain with unauthorized path
    const successDoc = await deleteFromR2("https://pub-testing123.r2.dev/documents/invoice.pdf");
    assert.equal(successDoc, false);

    // S3 client should never be invoked
    assert.equal(s3Calls.length, 0);
  });
});
