import {
  createCipheriv,
  createECDH,
  createPrivateKey,
  hkdfSync,
  randomBytes,
  sign,
} from "node:crypto";

// Web Push without a library: the message is encrypted for the phone alone
// (RFC 8291, aes128gcm) and signed with Pong's VAPID key (RFC 8292), so the
// phone's push service knows it's from us. Only Node's own crypto is used.

/** A phone that turned notifications on: where to send, and its keys (base64url). */
export type PushTarget = { endpoint: string; p256dh: string; auth: string };

/** Pong's VAPID key pair (base64url, as scripts/make-vapid-keys.mjs prints them). */
export type VapidKeys = { publicKey: string; privateKey: string; subject: string };

/**
 * The push services phones and browsers use. A push address must be on one
 * of them, so a made-up address can't make the server call anywhere else.
 */
const PUSH_HOSTS = [
  /^fcm\.googleapis\.com$/, // Chrome, Edge on Android, Samsung Internet
  /^android\.googleapis\.com$/,
  /^([a-z0-9-]+\.)*push\.apple\.com$/, // Safari, iPhone
  /^updates\.push\.services\.mozilla\.com$/, // Firefox
  /^([a-z0-9-]+\.)*notify\.windows\.com$/, // Edge on Windows
];

/** True for an https address on a known push service. */
export function isPushEndpoint(endpoint: unknown): endpoint is string {
  if (typeof endpoint !== "string" || endpoint.length > 1000) return false;
  try {
    const url = new URL(endpoint);
    return (
      url.protocol === "https:" &&
      !url.username &&
      !url.password &&
      (url.port === "" || url.port === "443") &&
      PUSH_HOSTS.some((h) => h.test(url.hostname))
    );
  } catch {
    return false;
  }
}

const RECORD_SIZE = 4096;

/**
 * Encrypts `payload` for one phone (RFC 8291). `salt` and `senderPrivate`
 * are only passed by tests; each message normally gets fresh ones.
 */
export function encryptPayload(
  payload: Buffer,
  target: Pick<PushTarget, "p256dh" | "auth">,
  { salt = randomBytes(16), senderPrivate }: { salt?: Buffer; senderPrivate?: Buffer } = {},
): Buffer {
  const uaPublic = Buffer.from(target.p256dh, "base64url");
  const authSecret = Buffer.from(target.auth, "base64url");
  if (uaPublic.length !== 65 || authSecret.length !== 16) throw new Error("Bad push keys");
  if (payload.length > RECORD_SIZE - 17 - 86) throw new Error("Push message too long");

  const ecdh = createECDH("prime256v1");
  if (senderPrivate) ecdh.setPrivateKey(senderPrivate);
  else ecdh.generateKeys();
  const asPublic = ecdh.getPublicKey();
  const shared = ecdh.computeSecret(uaPublic);

  const keyInfo = Buffer.concat([Buffer.from("WebPush: info\0"), uaPublic, asPublic]);
  const ikm = Buffer.from(hkdfSync("sha256", shared, authSecret, keyInfo, 32));
  const cek = Buffer.from(
    hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: aes128gcm\0"), 16),
  );
  const nonce = Buffer.from(
    hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: nonce\0"), 12),
  );

  const cipher = createCipheriv("aes-128-gcm", cek, nonce);
  // One record: the message, then the 0x02 "last record" delimiter.
  const body = Buffer.concat([
    cipher.update(Buffer.concat([payload, Buffer.from([2])])),
    cipher.final(),
    cipher.getAuthTag(),
  ]);

  const header = Buffer.alloc(21);
  salt.copy(header, 0);
  header.writeUInt32BE(RECORD_SIZE, 16);
  header.writeUInt8(asPublic.length, 20);
  return Buffer.concat([header, asPublic, body]);
}

/** The VAPID Authorization header for one push service (RFC 8292), good for 12 hours. */
export function vapidAuthorization(
  endpoint: string,
  keys: VapidKeys,
  now = Math.floor(Date.now() / 1000),
): string {
  const publicKey = Buffer.from(keys.publicKey, "base64url");
  if (publicKey.length !== 65) throw new Error("Bad VAPID public key");
  const key = createPrivateKey({
    key: {
      kty: "EC",
      crv: "P-256",
      d: keys.privateKey,
      x: publicKey.subarray(1, 33).toString("base64url"),
      y: publicKey.subarray(33, 65).toString("base64url"),
    },
    format: "jwk",
  });
  const part = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const unsigned = `${part({ typ: "JWT", alg: "ES256" })}.${part({
    aud: new URL(endpoint).origin,
    exp: now + 12 * 60 * 60,
    sub: keys.subject,
  })}`;
  const signature = sign("sha256", Buffer.from(unsigned), { key, dsaEncoding: "ieee-p1363" });
  return `vapid t=${unsigned}.${signature.toString("base64url")}, k=${keys.publicKey}`;
}

export type PushMessage = { title: string; body: string; url: string };

/**
 * Sends one notification. "gone" means the phone's push address no longer
 * works (uninstalled, or notifications turned off), so it can be removed.
 */
export async function sendPush(
  target: PushTarget,
  message: PushMessage,
  keys: VapidKeys,
): Promise<"sent" | "gone" | "failed"> {
  if (!isPushEndpoint(target.endpoint)) return "gone";
  let body: Buffer;
  try {
    body = encryptPayload(Buffer.from(JSON.stringify(message)), target);
  } catch {
    return "gone";
  }
  try {
    const res = await fetch(target.endpoint, {
      method: "POST",
      redirect: "error",
      headers: {
        Authorization: vapidAuthorization(target.endpoint, keys),
        "Content-Encoding": "aes128gcm",
        "Content-Type": "application/octet-stream",
        TTL: String(12 * 60 * 60),
        Urgency: "normal",
      },
      body: new Uint8Array(body),
    });
    if (res.status === 404 || res.status === 410) return "gone";
    return res.ok ? "sent" : "failed";
  } catch {
    return "failed";
  }
}

/** Pong's VAPID keys from the environment, or null when they aren't set. */
export function vapidKeys(env: Record<string, string | undefined> = process.env): VapidKeys | null {
  const publicKey = env.NEXT_PUBLIC_VAPID_PUBLIC_KEY?.trim();
  const privateKey = env.VAPID_PRIVATE_KEY?.trim();
  if (!publicKey || !privateKey) return null;
  const site = env.NEXT_PUBLIC_SITE_URL?.trim();
  const vercel = env.VERCEL_PROJECT_PRODUCTION_URL?.trim();
  const subject = site ? new URL(site).origin : vercel ? `https://${vercel}` : "https://localhost";
  return { publicKey, privateKey, subject };
}
