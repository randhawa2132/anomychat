// Replaces a lost recovery key, keeping everything this device can still unlock.
import type { AuthDict, MatrixClient } from "matrix-js-sdk";

type Auth = (makeRequest: (auth: AuthDict | null) => Promise<void>) => Promise<void>;
export type RecoveryLoss = { identity: boolean; messages: boolean };

/** What would be lost by making a new recovery key on this device. */
export async function recoveryLoss(client: MatrixClient): Promise<RecoveryLoss> {
  const crypto = client.getCrypto();
  if (!crypto) throw new Error("Encryption is unavailable.");
  const [ready, status, backup, backupKey, activeVersion] = await Promise.all([
    crypto.isCrossSigningReady(),
    crypto.getCrossSigningStatus(),
    crypto.getKeyBackupInfo(),
    crypto.getSessionBackupPrivateKey(),
    crypto.getActiveSessionBackupVersion(),
  ]);
  const keys = status.privateKeysCachedLocally;
  return {
    identity: !(ready && keys.masterKey && keys.selfSigningKey && keys.userSigningKey),
    messages: !(backup?.version && backupKey && activeVersion === backup.version),
  };
}

/** Makes a new recovery key. `auth` is required when something will be lost. */
export async function replaceRecoveryKey(client: MatrixClient, loss: RecoveryLoss, auth?: Auth): Promise<string> {
  const crypto = client.getCrypto();
  if (!crypto) throw new Error("Encryption is unavailable.");
  if (loss.identity || loss.messages) {
    if (!auth) throw new Error("Enter your password.");
    // The SDK deletes the old backup before it checks the password, so check it first.
    // Deleting an empty list of devices asks for the password and changes nothing.
    await auth(async (dict) => { await client.deleteMultipleDevices([], dict ?? undefined); });
  }
  const key = await crypto.createRecoveryKeyFromPassphrase();
  if (!key.encodedPrivateKey) throw new Error("Could not generate a recovery key.");
  if (loss.identity) await crypto.resetEncryption(auth!);
  await crypto.bootstrapSecretStorage({
    createSecretStorageKey: async () => key,
    setupNewSecretStorage: true,
    setupNewKeyBackup: loss.messages && !loss.identity,
  });
  return key.encodedPrivateKey;
}
