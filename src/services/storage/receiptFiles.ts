import { Platform } from 'react-native';

function receiptDirectory(owner: string) {
  if (Platform.OS === 'web' || !/^[A-Za-z0-9_-]+$/.test(owner)) return;
  const { Directory, Paths } = require('expo-file-system') as typeof import('expo-file-system');
  return new Directory(Paths.document, 'qp-receipts', owner);
}

export function discardAccountReceipts(owner: string) {
  try {
    const dir = receiptDirectory(owner);
    if (dir?.exists) dir.delete();
  } catch {
    // Best effort, like the account-scoped bill cache.
  }
}

export function receiptFile(owner: string, bill: string, image: string, create = false) {
  if (![bill, image].every(key => /^[A-Za-z0-9_-]+$/.test(key))) return;
  try {
    const dir = receiptDirectory(owner);
    if (!dir) return;
    if (create) dir.create({ intermediates: true, idempotent: true });
    const { File } = require('expo-file-system') as typeof import('expo-file-system');
    return new File(dir, [bill, image, 'jpg'].join('.'));
  } catch {
    return;
  }
}

// Never follow an arbitrary path from a row, invitation or legacy cache.
export function pendingReceiptId(owner: string, bill: string, uri?: string) {
  if (!uri?.startsWith('file://')) return;
  const id = uri.match(/\.(bill_\d+_[a-f0-9]{16})\.jpg$/)?.[1];
  if (id && receiptFile(owner, bill, id)?.uri === uri) return id;
}
