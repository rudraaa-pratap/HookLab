import { createHash } from 'node:crypto';
import { BODY_PREVIEW_MAX_BYTES } from '@hooklab/shared';

export interface BodyInspectionResult {
  bodySize: number;
  bodySha256: string;
  isBinary: boolean;
  bodyPreview: string | null;
}

const utf8FatalDecoder = new TextDecoder('utf-8', { fatal: true });

function decodeUtf8Preview(buffer: Buffer, maxBytes: number): string {
  if (buffer.byteLength <= maxBytes) {
    return utf8FatalDecoder.decode(buffer);
  }

  // Step back up to 3 bytes so slicing never splits a multi-byte UTF-8 sequence.
  for (let end = maxBytes; end >= Math.max(0, maxBytes - 3); end--) {
    try {
      return utf8FatalDecoder.decode(buffer.subarray(0, end));
    } catch {
      continue;
    }
  }

  return '';
}

/** Inspect raw request bytes for SHA-256 integrity, UTF-8 validity, and search preview. */
export function inspectBody(rawBody: Buffer): BodyInspectionResult {
  const bodySize = rawBody.byteLength;
  const bodySha256 = createHash('sha256').update(rawBody).digest('hex');

  if (bodySize === 0) {
    return {
      bodySize: 0,
      bodySha256,
      isBinary: false,
      bodyPreview: null,
    };
  }

  // PostgreSQL `text` rejects NUL bytes even inside otherwise valid UTF-8.
  if (rawBody.includes(0)) {
    return {
      bodySize,
      bodySha256,
      isBinary: true,
      bodyPreview: null,
    };
  }

  try {
    utf8FatalDecoder.decode(rawBody);
  } catch {
    return {
      bodySize,
      bodySha256,
      isBinary: true,
      bodyPreview: null,
    };
  }

  return {
    bodySize,
    bodySha256,
    isBinary: false,
    bodyPreview: decodeUtf8Preview(rawBody, BODY_PREVIEW_MAX_BYTES),
  };
}
