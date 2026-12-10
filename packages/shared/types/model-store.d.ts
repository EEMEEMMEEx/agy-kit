export interface CustomModelRecord {
  schema: number;
  id: string;
  name: string;
  provider: string;
  apiFormat: string;
  apiUrl: string;
  modelId: string;
  displayName?: string;
  description?: string;
  apiKey: string;
  enabled: boolean;
  customHeaders: Record<string, string>;
  capabilities: Record<string, unknown>;
  extensions: Record<string, unknown>;
  updatedAt: string;
}

export interface RedactModelOptions {
  placeholder?: string;
  redactHeaders?: boolean;
  redactGoogleAccounts?: boolean;
}

export interface PluginPublicModel {
  id: string;
  name: string;
  provider: string;
  apiFormat: string;
  apiUrl: string;
  modelId: string;
  hasApiKey: boolean;
  apiKeyPreview: string;
  enabled: boolean;
  updatedAt: string | null;
}

export declare const CUSTOM_MODEL_SCHEMA: number;
export declare const REDACTED_PLACEHOLDER: string;
export declare const MASK_PLACEHOLDER: string;
export declare function isMaskedSecret(value: unknown): boolean;
export declare function maskApiKey(apiKey: string): string;
export declare function createCustomModelRecord(input: unknown): CustomModelRecord;
export declare function redactModelRecord<T extends object>(record: T, options?: RedactModelOptions): T;
export declare function toPatcherModelEntry(record: CustomModelRecord): Record<string, unknown>;
export declare function fromPatcherModelEntry(entry: unknown): CustomModelRecord | null;
export declare function toPluginModelRecord(record: CustomModelRecord): Record<string, unknown>;
export declare function toPluginPublicModel(record: CustomModelRecord): PluginPublicModel;
export declare function toGatewayProviderRoute(
  record: CustomModelRecord,
  options?: { includeApiKey?: boolean },
): Record<string, unknown>;
