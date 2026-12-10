export async function withRetry<T>(
    fn: () => Promise<T>,
    times = 2,
): Promise<T> {
    let last: unknown;
    for (let i = 0; i <= times; i++) {
        try {
            return await fn();
        } catch (e) {
            last = e;
        }
    }
    throw last;
}
// verification.ts 안에서: await withRetry(() => deps.checkBand(...))
