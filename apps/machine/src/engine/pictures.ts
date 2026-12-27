/** A picture a person gave, for a model that reads them. */
export type Picture = { name: string; type: string; content: Buffer };

/** The newest in one turn. */
export const MOST_PICTURES = 10;
/** More is only a file: a provider that refuses one picture refuses the whole conversation. */
const MAX_PICTURE = 3.5 * 2 ** 20;

/** What a model is shown, by its content: a name says little. Null: it is only a file. */
export function pictureType(content: Buffer): string | null {
  if (content.length > MAX_PICTURE) return null;
  const head = content.subarray(0, 12).toString("latin1");
  if (head.startsWith("\x89PNG\r\n\x1a\n")) return "image/png";
  if (head.startsWith("\xff\xd8\xff")) return "image/jpeg";
  if (/^GIF8[79]a/.test(head)) return "image/gif";
  if (/^RIFF.{4}WEBP/s.test(head)) return "image/webp";
  return null;
}
