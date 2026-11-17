import { Request, Response, NextFunction } from "express";
import crypto from "crypto";
import multer from "multer";
import { uploadToR2 } from "../config/r2.js";
import { isR2Configured } from "../config/env.js";

// Memory storage keeps all incoming bytes in RAM without touching Render's ephemeral disk
const storage = multer.memoryStorage();

// Max allowed payload size across all media types (50 MB)
export const MAX_VIDEO_SIZE = 50 * 1024 * 1024;
export const MAX_POSTER_SIZE = 5 * 1024 * 1024;

export const uploadMiddleware = multer({
  storage,
  limits: {
    fileSize: MAX_VIDEO_SIZE,
    files: 1,
  },
});

export type AllowedMediaType =
  | "video/mp4"
  | "video/webm"
  | "image/jpeg"
  | "image/png"
  | "image/webp";

/**
 * Validates actual binary signatures (magic bytes) from buffer header.
 * Prevents extension spoofing and disguised executables.
 */
export const detectFileSignature = (
  buffer: Buffer
): { mimeType: AllowedMediaType; extension: string; category: "video" | "poster" } | null => {
  if (!buffer || buffer.length < 12) return null;

  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { mimeType: "image/jpeg", extension: "jpg", category: "poster" };
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return { mimeType: "image/png", extension: "png", category: "poster" };
  }

  // WebP: RIFF (bytes 0..3) and WEBP (bytes 8..11)
  if (
    buffer.toString("ascii", 0, 4) === "RIFF" &&
    buffer.toString("ascii", 8, 12) === "WEBP"
  ) {
    return { mimeType: "image/webp", extension: "webp", category: "poster" };
  }

  // MP4: ISO BMFF box with "ftyp" signature at bytes 4..7
  if (buffer.toString("ascii", 4, 8) === "ftyp") {
    return { mimeType: "video/mp4", extension: "mp4", category: "video" };
  }

  // WebM: Matroska/EBML container header (1A 45 DF A3)
  if (
    buffer[0] === 0x1a &&
    buffer[1] === 0x45 &&
    buffer[2] === 0xdf &&
    buffer[3] === 0xa3
  ) {
    return { mimeType: "video/webm", extension: "webm", category: "video" };
  }

  return null;
};

/**
 * Express error wrapper for Multer file upload errors
 */
export const handleMulterUpload = (req: Request, res: Response, next: NextFunction) => {
  uploadMiddleware.single("file")(req, res, (err: any) => {
    if (err) {
      if (err instanceof multer.MulterError) {
        if (err.code === "LIMIT_FILE_SIZE") {
          res.status(400).json({
            success: false,
            error: `File size exceeds the maximum limit of ${MAX_VIDEO_SIZE / (1024 * 1024)} MB.`,
            code: "FILE_TOO_LARGE",
          });
          return;
        }
        res.status(400).json({
          success: false,
          error: `Upload error: ${err.message}`,
          code: "UPLOAD_ERROR",
        });
        return;
      }
      res.status(400).json({
        success: false,
        error: err.message || "Failed to process uploaded file.",
        code: "UPLOAD_ERROR",
      });
      return;
    }
    next();
  });
};

/**
 * POST /api/admin/media/upload
 * Handles authenticated admin uploads for videos and posters
 */
export const uploadMedia = async (req: Request, res: Response): Promise<void> => {
  try {
    const file = req.file;

    if (!file || !file.buffer) {
      res.status(400).json({
        success: false,
        error: "No file was provided in the upload request.",
        code: "NO_FILE",
      });
      return;
    }

    // Verify binary magic bytes to prevent spoofed content types
    const detected = detectFileSignature(file.buffer);
    if (!detected) {
      res.status(400).json({
        success: false,
        error:
          "Invalid file content. Allowed formats are MP4, WebM (for videos) and JPEG, PNG, WebP (for posters).",
        code: "INVALID_FILE_SIGNATURE",
      });
      return;
    }

    // Enforce category-specific size restrictions
    if (detected.category === "poster" && file.size > MAX_POSTER_SIZE) {
      res.status(400).json({
        success: false,
        error: `Poster image exceeds the 5 MB limit (${(file.size / (1024 * 1024)).toFixed(1)} MB). Please compress or optimize the image.`,
        code: "POSTER_TOO_LARGE",
      });
      return;
    }

    if (detected.category === "video" && file.size > MAX_VIDEO_SIZE) {
      res.status(400).json({
        success: false,
        error: `Video file exceeds the 50 MB limit (${(file.size / (1024 * 1024)).toFixed(1)} MB). Please compress or optimize the video.`,
        code: "VIDEO_TOO_LARGE",
      });
      return;
    }

    // Generate random unguessable key; never trust frontend filenames or paths
    const uniqueId = crypto.randomUUID();
    const folder = detected.category === "video" ? "videos" : "posters";
    const key = `${folder}/${uniqueId}.${detected.extension}`;

    // Upload to Cloudflare R2
    const publicUrl = await uploadToR2(file.buffer, key, detected.mimeType);

    res.status(200).json({
      success: true,
      message: "Media uploaded successfully to Cloudflare R2",
      data: {
        url: publicUrl,
        key,
        mimeType: detected.mimeType,
        category: detected.category,
        size: file.size,
        originalName: file.originalname,
      },
    });
  } catch (error: any) {
    console.error("[MEDIA UPLOAD ERROR]", error?.message || error);

    const isNotConfigured =
      error?.message?.includes("not configured") || !isR2Configured();

    res.status(isNotConfigured ? 503 : 500).json({
      success: false,
      error:
        error?.message ||
        "An unexpected error occurred while uploading media to storage.",
      code: isNotConfigured ? "STORAGE_NOT_CONFIGURED" : "UPLOAD_FAILED",
    });
  }
};
