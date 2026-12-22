// Encrypted call setup for group calls. matrix-js-sdk 42 leaves this part unimplemented
// (see sendVoipEvent in its webrtc/call.ts), so check here before updating the SDK.
import type { MatrixClient } from "matrix-js-sdk";
import { MatrixCall } from "matrix-js-sdk/lib/webrtc/call";

type CallInternals = {
  client: MatrixClient;
  callId: string;
  ourPartyId: string;
  groupCallId?: string;
  invitee?: string;
  opponentDeviceId?: string;
  opponentSessionId?: string;
  hasOpponentDeviceInfo?: boolean;
  toDeviceSeq: number;
  getOpponentMember(): { userId: string } | undefined;
  initOpponentCrypto(): Promise<void>;
  sendVoipEvent(type: string, content: Record<string, unknown>): Promise<void>;
};

const calls = MatrixCall.prototype as unknown as CallInternals;
const sendRoomEvent = calls.sendVoipEvent;

calls.initOpponentCrypto = async function () {
  if (!this.opponentDeviceId) return;
  const userId = this.invitee || this.getOpponentMember()?.userId;
  const crypto = this.client.getCrypto();
  if (!userId || !crypto) throw new Error("Encryption is unavailable for this call.");
  await crypto.getUserDeviceInfo([userId], true);
  const status = await crypto.getDeviceVerificationStatus(userId, this.opponentDeviceId);
  if (!status?.signedByOwner) throw new Error(`${userId} joined from a device they have not verified.`);
  this.hasOpponentDeviceInfo = true;
};

calls.sendVoipEvent = async function (type, content) {
  if (!this.opponentDeviceId) return sendRoomEvent.call(this, type, content);
  const userId = this.invitee || this.getOpponentMember()?.userId;
  if (!userId || !this.hasOpponentDeviceInfo) throw new Error("This call has no trusted device to talk to.");
  await this.client.encryptAndSendToDevice(type, [{ userId, deviceId: this.opponentDeviceId }], {
    ...content,
    version: "1",
    call_id: this.callId,
    party_id: this.ourPartyId,
    conf_id: this.groupCallId,
    device_id: this.client.getDeviceId(),
    sender_session_id: this.client.getSessionId(),
    dest_session_id: this.opponentSessionId,
    seq: this.toDeviceSeq++,
  });
};
