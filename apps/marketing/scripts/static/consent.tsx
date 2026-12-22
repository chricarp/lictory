import { createRoot } from "react-dom/client";

import ConsentManager from "@lictory/marketing/components/consent/consent-manager";

// The consent manager on a page without the React runtime: first in the
// body, as the layout renders it, so the banner leads the tab order.
const root = document.createElement("div");
root.style.display = "contents";
document.body.prepend(root);
createRoot(root).render(
  <ConsentManager privacyHref="/privacy" site="marketing" />,
);
