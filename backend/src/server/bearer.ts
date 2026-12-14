import { timingSafeEqual } from 'node:crypto';

export function bearerIdentity(token: string, id: string) {
  const expected = Buffer.from(`Bearer ${token}`);
  return (authorization: string | undefined) => {
    if (!authorization) return undefined;
    const supplied = Buffer.from(authorization);
    return supplied.length === expected.length && timingSafeEqual(expected, supplied) ? id : undefined;
  };
}
