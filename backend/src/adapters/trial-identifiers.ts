import { z } from 'zod';

export const driveId = /^[a-zA-Z0-9_-]{1,128}$/;
export const notionToken = /^[!-~]+$/;

export const notionId = z.string()
  .regex(/^(?:[a-f0-9]{32}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/i)
  .transform(value => {
    const id = value.toLowerCase().replaceAll('-', '');
    return [id.slice(0, 8), id.slice(8, 12), id.slice(12, 16), id.slice(16, 20), id.slice(20)].join('-');
  });
