import { createHash } from "node:crypto";

const letters = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
/** A short permanent ID for an account. The app works out the same one in src/member-id.ts. */
export function memberId(userId) {
  const bytes = createHash("sha256").update(`anomychat-member:${userId}`).digest();
  let bits = 0n;
  for (const byte of bytes.subarray(0, 5)) bits = bits << 8n | BigInt(byte);
  const text = Array.from({ length: 8 }, (_, index) => letters[Number(bits >> BigInt(35 - index * 5) & 31n)]).join("");
  return `${text.slice(0, 4)}-${text.slice(4)}`;
}
