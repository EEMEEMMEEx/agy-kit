import type { CustomModelRecord, RedactModelOptions } from '../model-store.js';

export interface SecretCodec {
  encrypt?(value: string): string;
  decrypt?(value: string): string;
  encryptString?(value: string): string;
  decryptString?(value: string): string;
}

export declare const plaintextCodec: Required<Pick<SecretCodec, 'encrypt' | 'decrypt'>>;

export interface FileModelStore {
  filePath: string;
  read(): CustomModelRecord[];
  findById(id: string): CustomModelRecord | null;
  write(records: CustomModelRecord[]): number;
  upsert(record: CustomModelRecord): CustomModelRecord;
  remove(id: string): number;
  redacted(options?: RedactModelOptions): CustomModelRecord[];
}

export declare function createFileModelStore(options: {
  filePath: string;
  codec?: SecretCodec;
  atomicWrite?: (target: string, content: string) => void;
  schemaVersion?: number;
}): FileModelStore;
