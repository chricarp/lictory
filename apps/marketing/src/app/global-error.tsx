"use client";

import { useEffect } from "react";

import { trackRenderFailure } from "@lictory/core/lib/analytics/client";
import {
  getStartedLabel,
  repositoryLabel,
  repositoryUrl,
  tryUrl,
} from "@lictory/marketing/lib/get-started";

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    trackRenderFailure(error.digest);
  }, [error]);

  return (
    <html lang="en">
      <body style={{ margin: 0 }}>
        {/* The root layout can fail before its stylesheet is available. */}
        <style>{`
          .recovery { box-sizing: border-box; min-height: 100dvh; display: grid; place-content: center; gap: 28px; padding: 24px; background: #1b3df0; color: #fff; font-family: system-ui, sans-serif; }
          .recovery h1 { max-width: 9em; margin: 0; font-size: clamp(40px, 8vw, 72px); line-height: 1; letter-spacing: -0.045em; font-weight: 600; }
          .recovery div { display: flex; flex-wrap: wrap; gap: 10px; }
          .recovery :is(button, a) { font: inherit; padding: 12px 18px; border-radius: 9px; border: 1px solid rgb(255 255 255 / 0.6); background: transparent; color: inherit; cursor: pointer; text-decoration: none; }
          .recovery button { background: #fff; color: #1b3df0; }
        `}</style>
        <main className="recovery">
          <h1>Lictory could not open this page</h1>
          <div>
            <button onClick={reset}>Try again</button>
            <a href={tryUrl}>{getStartedLabel}</a>
            <a href={repositoryUrl}>{repositoryLabel}</a>
          </div>
        </main>
      </body>
    </html>
  );
}
