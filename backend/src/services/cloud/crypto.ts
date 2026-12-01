import crypto from "crypto";
import { config } from "../../config";

/**
 * Stored cloud credentials are encrypted with AES-256-GCM. The envelope is `v1.<iv>.<tag>.<ciphertext>` (base64url).
 * The key comes from CONNECTION_KEY. Outside production a key derived from JWT_SECRET is used so local setup is
 * zero-config; in production there is deliberately no fallback.
 */
export class KeyMissingError extends Error {
  constructor() {
    super("CONNECTION_KEY is not configured, so credentials cannot be stored. Use a role-based connection or set CONNECTION_KEY (openssl rand -base64 32).");
  }
}

const key = (): Buffer => {
  if (config.connectionKey) return config.connectionKey;
  if (config.production) throw new KeyMissingError();
  return crypto.scryptSync(config.jwtSecret, "cloudtrace-dev-connection-key", 32);
};

const b64 = (b: Buffer) => b.toString("base64url");

export function encryptSecret(plain: unknown, aad = ""): string {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", key(), iv);
  c.setAAD(Buffer.from(aad));
  const ct = Buffer.concat([c.update(JSON.stringify(plain), "utf8"), c.final()]);
  return ["v1", b64(iv), b64(c.getAuthTag()), b64(ct)].join(".");
}

/** `aad` binds the ciphertext to its owner (the connection id), so a blob copied to another row will not decrypt. */
export function decryptSecret<T = unknown>(envelope: string, aad = ""): T {
  const [v, iv, tag, ct] = envelope.split(".");
  if (v !== "v1" || !iv || !tag || !ct) throw new Error("Unsupported credential format");
  const d = crypto.createDecipheriv("aes-256-gcm", key(), Buffer.from(iv, "base64url"));
  d.setAAD(Buffer.from(aad));
  d.setAuthTag(Buffer.from(tag, "base64url"));
  return JSON.parse(Buffer.concat([d.update(Buffer.from(ct, "base64url")), d.final()]).toString("utf8")) as T;
}
