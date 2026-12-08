import { identityColor } from "@lictory/ui/identity-color";

// Each person keeps their identity color wherever their caret appears, so the
// caret matches their avatar and keeps white label text above 4.5:1 in both
// themes.
export function personColor(userId: string) {
  return identityColor(userId);
}
