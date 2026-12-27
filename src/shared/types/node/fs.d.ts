export declare function renameWithRetry(src: string, dst: string, options?: { maxAttempts?: number; baseDelayMs?: number }): void;
export declare function atomicWriteFileSync(targetPath: string, content: string | Uint8Array, options?: { encoding?: BufferEncoding; mode?: number }): void;
export declare function isProcessAlive(pid: number): boolean;
export declare function isLockActive(lockPath: string, options?: { staleMs?: number }): boolean;
export declare function acquireFileLock(
  lockPath: string,
  options?: { purpose?: string; staleMs?: number; unreadableGraceMs?: number },
): { lockPath: string; release(): void };
