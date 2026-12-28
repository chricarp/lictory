import { sniffLogo } from "@lictory/core/branding/logo";
import { MAX_PROFILE_PHOTO_SIZE } from "@lictory/core/profile/photo";
import { loadNativePackage } from "@lictory/core/lib/native-package";
import { tr } from "@lictory/core/i18n/text";

export class PhotoError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 404 | 413 | 415,
  ) {
    super(message);
  }
}

export async function normalizePhoto(bytes: Uint8Array) {
  if (!bytes.length) throw new PhotoError(tr("Choose a photo to upload."), 400);
  if (bytes.length > MAX_PROFILE_PHOTO_SIZE)
    throw new PhotoError(tr("Choose a photo smaller than 4 MB."), 413);
  if (!sniffLogo(bytes))
    throw new PhotoError(tr("Choose a JPEG, PNG or WebP photo."), 415);
  // The image library and its native binary load with the first photo, not
  // with the server; a failure to load is not the photo's fault.
  const { default: sharp } = await loadNativePackage(
    "sharp",
    tr("Processing profile photos"),
    () => import("sharp"),
  );
  try {
    // Decode untrusted pixels, bound memory, honor orientation, and strip all
    // metadata. Only the first frame is used, keeping avatars static.
    return await sharp(bytes, {
      limitInputPixels: 25_000_000,
      failOn: "warning",
    })
      .rotate()
      .resize(256, 256, { fit: "cover", position: "centre" })
      .webp({ quality: 85 })
      .toBuffer();
  } catch {
    throw new PhotoError(
      tr(
        "This photo could not be read. Choose another image (up to 25 megapixels).",
      ),
      400,
    );
  }
}
