import {
  createDecipheriv,
  createECDH,
  createPublicKey,
  hkdfSync,
  randomBytes,
  verify,
} from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  encryptPayload,
  isPushEndpoint,
  sendPush,
  vapidAuthorization,
  vapidKeys,
  type VapidKeys,
} from "./web-push";

// A phone: its key pair and auth secret, as pushManager.subscribe makes them.
function phone() {
  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  const auth = randomBytes(16);
  return {
    ecdh,
    target: {
      endpoint: "https://fcm.googleapis.com/fcm/send/abc",
      p256dh: ecdh.getPublicKey().toString("base64url"),
      auth: auth.toString("base64url"),
    },
    auth,
  };
}

// What the phone does with a message (RFC 8291), written out separately.
function decrypt(body: Buffer, ua: ReturnType<typeof phone>): string {
  const salt = body.subarray(0, 16);
  const idLen = body.readUInt8(20);
  const asPublic = body.subarray(21, 21 + idLen);
  const cipherText = body.subarray(21 + idLen);
  const shared = ua.ecdh.computeSecret(asPublic);
  const info = Buffer.concat([Buffer.from("WebPush: info\0"), ua.ecdh.getPublicKey(), asPublic]);
  const ikm = Buffer.from(hkdfSync("sha256", shared, ua.auth, info, 32));
  const cek = Buffer.from(
    hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: aes128gcm\0"), 16),
  );
  const nonce = Buffer.from(
    hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: nonce\0"), 12),
  );
  const decipher = createDecipheriv("aes-128-gcm", cek, nonce);
  decipher.setAuthTag(cipherText.subarray(-16));
  const plain = Buffer.concat([decipher.update(cipherText.subarray(0, -16)), decipher.final()]);
  expect(plain.at(-1)).toBe(2); // the last-record delimiter
  return plain.subarray(0, -1).toString();
}

function keys(): VapidKeys {
  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  return {
    publicKey: ecdh.getPublicKey().toString("base64url"),
    privateKey: ecdh.getPrivateKey().toString("base64url"),
    subject: "https://pong.example",
  };
}

describe("encryptPayload", () => {
  it("encrypts so only that phone can read it", () => {
    const ua = phone();
    const body = encryptPayload(Buffer.from('{"title":"Payday"}'), ua.target);
    expect(body.readUInt32BE(16)).toBe(4096);
    expect(decrypt(body, ua)).toBe('{"title":"Payday"}');
  });

  it("gives every message fresh keys", () => {
    const ua = phone();
    const a = encryptPayload(Buffer.from("same"), ua.target);
    const b = encryptPayload(Buffer.from("same"), ua.target);
    expect(a.equals(b)).toBe(false);
  });

  it("another phone can't read it", () => {
    const body = encryptPayload(Buffer.from("secret"), phone().target);
    expect(() => decrypt(body, phone())).toThrow();
  });

  it("refuses bad keys and messages that are too long", () => {
    const ua = phone();
    expect(() => encryptPayload(Buffer.from("x"), { ...ua.target, p256dh: "AAAA" })).toThrow();
    expect(() => encryptPayload(Buffer.alloc(4000), ua.target)).toThrow(/too long/);
  });
});

describe("vapidAuthorization", () => {
  it("signs a token for the push service with Pong's key", () => {
    const k = keys();
    const header = vapidAuthorization("https://fcm.googleapis.com/fcm/send/abc", k, 1_000_000);
    const [, token, key] = header.match(/^vapid t=([^,]+), k=(.+)$/)!;
    expect(key).toBe(k.publicKey);

    const [head, claims, sig] = token.split(".");
    expect(JSON.parse(Buffer.from(head, "base64url").toString())).toEqual({
      typ: "JWT",
      alg: "ES256",
    });
    expect(JSON.parse(Buffer.from(claims, "base64url").toString())).toEqual({
      aud: "https://fcm.googleapis.com",
      exp: 1_000_000 + 12 * 60 * 60,
      sub: "https://pong.example",
    });

    const pub = Buffer.from(k.publicKey, "base64url");
    const publicKey = createPublicKey({
      key: {
        kty: "EC",
        crv: "P-256",
        x: pub.subarray(1, 33).toString("base64url"),
        y: pub.subarray(33).toString("base64url"),
      },
      format: "jwk",
    });
    const ok = verify(
      "sha256",
      Buffer.from(`${head}.${claims}`),
      { key: publicKey, dsaEncoding: "ieee-p1363" },
      Buffer.from(sig, "base64url"),
    );
    expect(ok).toBe(true);
  });
});

describe("isPushEndpoint", () => {
  it("allows the phones' push services", () => {
    for (const url of [
      "https://fcm.googleapis.com/fcm/send/abc",
      "https://web.push.apple.com/QGx",
      "https://updates.push.services.mozilla.com/wpush/v2/abc",
      "https://wns2-par02p.notify.windows.com/w/?token=abc",
    ]) {
      expect(isPushEndpoint(url), url).toBe(true);
    }
  });

  it("refuses anywhere else, so the server can't be sent elsewhere", () => {
    for (const url of [
      "http://fcm.googleapis.com/fcm/send/abc",
      "https://fcm.googleapis.com.evil.example/x",
      "https://evilpush.apple.com.example/x",
      "https://169.254.169.254/latest/meta-data",
      "https://localhost/x",
      "https://user:pw@fcm.googleapis.com/x",
      "https://fcm.googleapis.com:8443/x",
      "not a url",
      42,
    ]) {
      expect(isPushEndpoint(url), String(url)).toBe(false);
    }
  });
});

describe("sendPush", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("posts the encrypted message with the VAPID header", async () => {
    const fetch = vi.fn(async () => new Response(null, { status: 201 }));
    vi.stubGlobal("fetch", fetch);
    const ua = phone();
    expect(await sendPush(ua.target, { title: "Payday", body: "₱18,500", url: "/" }, keys())).toBe(
      "sent",
    );
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(ua.target.endpoint);
    const headers = init.headers as Record<string, string>;
    expect(headers["Content-Encoding"]).toBe("aes128gcm");
    expect(headers.Authorization).toMatch(/^vapid t=/);
    expect(JSON.parse(decrypt(Buffer.from(init.body as Uint8Array), ua))).toEqual({
      title: "Payday",
      body: "₱18,500",
      url: "/",
    });
  });

  it("reports a phone that's gone (404/410) so it can be removed", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(null, { status: 410 })),
    );
    expect(await sendPush(phone().target, { title: "x", body: "", url: "/" }, keys())).toBe("gone");
  });

  it("never calls an address outside the push services", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const target = { ...phone().target, endpoint: "https://internal.example/admin" };
    expect(await sendPush(target, { title: "x", body: "", url: "/" }, keys())).toBe("gone");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("treats a network error as failed, not gone", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Promise.reject(new Error("offline"))),
    );
    expect(await sendPush(phone().target, { title: "x", body: "", url: "/" }, keys())).toBe(
      "failed",
    );
  });
});

describe("vapidKeys", () => {
  it("needs both keys", () => {
    expect(vapidKeys({ NEXT_PUBLIC_VAPID_PUBLIC_KEY: "a" })).toBeNull();
  });

  it("uses the site's address as the contact", () => {
    expect(
      vapidKeys({
        NEXT_PUBLIC_VAPID_PUBLIC_KEY: "a",
        VAPID_PRIVATE_KEY: "b",
        NEXT_PUBLIC_SITE_URL: "https://pong.example/",
      }),
    ).toEqual({ publicKey: "a", privateKey: "b", subject: "https://pong.example" });
  });
});
