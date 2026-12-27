export interface ValidationResult<T = unknown> {
  ok: boolean;
  code?: string | null;
  errors: string[];
  value: T | null;
}
export declare const UNSAFE_OBJECT_KEYS: readonly string[];
export declare function isSafeKey(key: unknown): boolean;
export declare function hasUnsafeKey(value: unknown, options?: { recursive?: boolean }): boolean;
export declare function validateHttpUrl(value: unknown, options?: { allowLocal?: boolean; allowEmbeddedCredentials?: boolean }): ValidationResult<string>;
export declare function validateProviderConfig(input: unknown): ValidationResult<Record<string, unknown>>;
export declare function validateCustomModelRecord(input: unknown): ValidationResult<Record<string, unknown>>;
export declare function validateKitConfig(input: unknown): ValidationResult<Record<string, unknown>>;
export declare function validateGatewayModelsMap(input: unknown): ValidationResult<Record<string, unknown>>;
