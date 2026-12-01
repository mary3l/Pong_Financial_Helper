// Makes Pong's VAPID key pair for phone notifications (Web Push), once.
//   node scripts/make-vapid-keys.mjs
// Put both lines in Vercel (Settings > Environment Variables) and .env.local.
// Keep VAPID_PRIVATE_KEY secret. A new pair stops phones that turned
// notifications on with the old one, so they'd have to turn them on again.
import { generateKeyPairSync } from "node:crypto";

const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
const pub = publicKey.export({ format: "jwk" });
const priv = privateKey.export({ format: "jwk" });
const raw = Buffer.concat([
  Buffer.from([4]),
  Buffer.from(pub.x, "base64url"),
  Buffer.from(pub.y, "base64url"),
]);

console.log(`NEXT_PUBLIC_VAPID_PUBLIC_KEY=${raw.toString("base64url")}`);
console.log(`VAPID_PRIVATE_KEY=${priv.d}`);
