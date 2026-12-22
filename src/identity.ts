// Notices when someone's encryption identity is replaced, for example after a stolen password.
import type { MatrixClient, Room } from "matrix-js-sdk";

/** People who would receive this room's keys and whose identity changed since this device accepted it. */
export async function changedIdentities(client: MatrixClient, room: Room): Promise<string[]> {
  const crypto = client.getCrypto();
  if (!crypto) return [];
  const ownId = client.getUserId();
  const changed: string[] = [];
  for (const member of [...room.getJoinedMembers(), ...room.getMembersWithMembership("invite")]) {
    if (member.userId === ownId) continue;
    const status = await crypto.getUserVerificationStatus(member.userId);
    if (status.needsUserApproval || (status.wasCrossSigningVerified() && !status.isCrossSigningVerified())) changed.push(member.userId);
  }
  return changed;
}

/** Stops a send while someone's new identity has not been accepted. */
export async function requireKnownIdentities(client: MatrixClient, room: Room): Promise<void> {
  const changed = await changedIdentities(client, room);
  if (changed.length) throw new Error(`the security identity of ${changed.join(", ")} changed. Check with them, then accept it in this room.`);
}

export async function acceptIdentity(client: MatrixClient, userId: string): Promise<void> {
  const crypto = client.getCrypto();
  if (!crypto) throw new Error("Encryption is unavailable.");
  const status = await crypto.getUserVerificationStatus(userId);
  if (status.wasCrossSigningVerified() && !status.isCrossSigningVerified()) await crypto.withdrawVerificationRequirement(userId);
  else await crypto.pinCurrentUserIdentity(userId);
}
