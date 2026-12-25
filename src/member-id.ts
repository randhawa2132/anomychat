const letters = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

/** A short permanent ID that tells apart people with the same display name. The admin panel shows the same one. */
export async function memberId(userId: string): Promise<string> {
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`anomychat-member:${userId}`)));
  const bits = [...hash.subarray(0, 5)].map((byte) => byte.toString(2).padStart(8, "0")).join("");
  const text = Array.from({ length: 8 }, (_, index) => letters[parseInt(bits.slice(index * 5, index * 5 + 5), 2)]).join("");
  return `${text.slice(0, 4)}-${text.slice(4)}`;
}
