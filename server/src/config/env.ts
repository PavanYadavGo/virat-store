import dotenv from "dotenv";
import path from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Load .env from server directory
dotenv.config({ path: path.resolve(__dirname, "../../.env") });

export const isBackendFeaturesEnabled = (): boolean => {
  return (
    process.env.BACKEND_FEATURES_ENABLED === "true" ||
    process.env.BACKEND_FEATURES_ENABLED === "1"
  );
};

export const isR2Configured = (): boolean => {
  return Boolean(
    config.R2.ACCOUNT_ID &&
    config.R2.ACCESS_KEY_ID &&
    config.R2.SECRET_ACCESS_KEY &&
    config.R2.BUCKET_NAME &&
    config.R2.PUBLIC_URL
  );
};

export const config = {
  PORT: parseInt(process.env.PORT || "5000", 10),
  NODE_ENV: process.env.NODE_ENV || "development",
  get BACKEND_FEATURES_ENABLED(): boolean {
    return isBackendFeaturesEnabled();
  },
  ALLOW_IN_MEMORY_FALLBACK:
    process.env.NODE_ENV === "production"
      ? false
      : process.env.ALLOW_IN_MEMORY_FALLBACK !== "false",
  CLIENT_URL: process.env.CLIENT_URL || "http://localhost:5173",
  MONGODB_URI: process.env.MONGODB_URI || "mongodb://localhost:27017/virat_store",
  JWT_SECRET: process.env.JWT_SECRET || "default_dev_secret_change_in_production",
  JWT_EXPIRES_IN: process.env.JWT_EXPIRES_IN || "7d",
  INITIAL_ADMIN_EMAIL: process.env.INITIAL_ADMIN_EMAIL || "admin@viratsports.com",
  INITIAL_ADMIN_PASSWORD: process.env.INITIAL_ADMIN_PASSWORD || "Admin@Virat2026!",
  SMTP: {
    HOST: process.env.SMTP_HOST || "smtp-relay.brevo.com",
    PORT: parseInt(process.env.SMTP_PORT || "587", 10),
    USER: process.env.SMTP_USER || "",
    PASS: process.env.SMTP_PASS || "",
    SENDER: process.env.CONTACT_SENDER_EMAIL || "noreply@viratsports.com",
    RECEIVER: process.env.CONTACT_RECEIVER_EMAIL || "support@viratsports.com",
  },
  R2: {
    ACCOUNT_ID: process.env.R2_ACCOUNT_ID || "",
    ACCESS_KEY_ID: process.env.R2_ACCESS_KEY_ID || "",
    SECRET_ACCESS_KEY: process.env.R2_SECRET_ACCESS_KEY || "",
    BUCKET_NAME: process.env.R2_BUCKET_NAME || "",
    PUBLIC_URL: (process.env.R2_PUBLIC_URL || "").replace(/\/+$/, ""),
    ADDITIONAL_PUBLIC_URLS: (process.env.R2_ADDITIONAL_PUBLIC_URLS || "")
      .split(",")
      .map((u) => u.trim().replace(/\/+$/, ""))
      .filter(Boolean),
  },
};
