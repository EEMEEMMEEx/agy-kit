export declare const STATE_HOME_ENV: string;
export declare const GATEWAY_DATA_ENV: string;
export declare const APP_DATA_ENV: string;
export interface PathOptions { platform?: string; env?: NodeJS.ProcessEnv; home?: string; override?: string }
export declare function resolveAbsoluteEnvPath(rawValue: string | undefined, fallback: string, platform?: string): string;
export declare function antigravityUserDataDir(options?: PathOptions): string;
export declare function devToolsPortFile(options?: PathOptions): string;
export declare function geminiRootDir(options?: PathOptions): string;
export declare function appDataDir(options?: PathOptions): string;
export declare function kitPaths(options?: PathOptions): Record<string, string>;
export declare function legacyPowertoolsPaths(options?: PathOptions): Record<string, string>;
export declare function patcherStateHome(options?: PathOptions): string;
export declare function gatewayDataDir(options?: PathOptions): string;
export declare function normalizeNativePath(p: string): string;
