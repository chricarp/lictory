import { shift } from "@lictory/ui/shift";
import { shiftCard } from "@lictory/marketing/lib/marketing-cards";
import { ogCardSize } from "@lictory/marketing/lib/og-card";

export const dynamic = "force-static";
export const size = ogCardSize;
export const contentType = "image/png";
export const alt = shift.name;

export default function Image() {
  return shiftCard();
}
