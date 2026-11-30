import { idbAll, idbDel, idbGet, idbSet } from './idb';
import { decryptBytes, encryptBytes, type EncryptedBlob } from './crypto';

export interface VaultFile {
  id: string;
  name: string;
  type: string;
  size: number;
  createdAt: number;
  blob: EncryptedBlob;
}

const MAX_BYTES = 40 * 1024 * 1024;

export async function addFileToVault(file: File): Promise<VaultFile> {
  if (file.size > MAX_BYTES) throw new Error('File is larger than 40 MB');
  const bytes = new Uint8Array(await file.arrayBuffer());
  const blob = await encryptBytes(bytes);
  const record: VaultFile = {
    id: crypto.randomUUID?.() ?? String(Date.now()),
    name: file.name,
    type: file.type || 'application/octet-stream',
    size: file.size,
    createdAt: Date.now(),
    blob,
  };
  await idbSet('vault', record.id, record);
  return record;
}

export async function listVault(): Promise<VaultFile[]> {
  const all = await idbAll<VaultFile>('vault');
  return all.map((a) => a.value).sort((a, b) => b.createdAt - a.createdAt);
}

export async function getVaultFile(id: string): Promise<VaultFile | undefined> {
  return idbGet<VaultFile>('vault', id);
}

export async function downloadVaultFile(id: string): Promise<void> {
  const record = await getVaultFile(id);
  if (!record) throw new Error('File not found');
  const bytes = await decryptBytes(record.blob);
  const blob = new Blob([bytes as unknown as BlobPart], { type: record.type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = record.name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export async function deleteVaultFile(id: string): Promise<void> {
  await idbDel('vault', id);
}
