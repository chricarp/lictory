import { Minus } from "lucide-react";

import {
  capabilityCell,
  type CapabilityCell,
} from "@lictory/marketing/content/comparisons";
import { formatDate } from "@lictory/marketing/components/marketing/page";
import { Tick } from "@lictory/marketing/components/marketing/views";
import type { ProductProfile } from "@lictory/marketing/content/products";

// Building blocks shared by the comparison, alternatives and roundup pages, so
// every page that states a fact about a product renders it the same way.

/** One answer of the comparison table: a mark or a word, and what qualifies it. */
export function CapabilityValue({ value }: { value: CapabilityCell }) {
  const { answer, detail, text } = capabilityCell(value);
  return (
    <span className="answer" data-answer={answer}>
      {answer === "yes" ? (
        <Tick />
      ) : answer === "no" ? (
        <Minus aria-hidden />
      ) : null}
      <span>{text}</span>
      {detail ? <small>{detail}</small> : null}
    </span>
  );
}

/** Where the facts about other products come from, and when they were checked. */
export function Sources({ products }: { products: readonly ProductProfile[] }) {
  const others = products.filter((product) => product.id !== "lictory");
  if (!others.length) return null;
  return (
    <section aria-labelledby="sources-title" className="page-sources">
      <h2 id="sources-title">Sources</h2>
      <p>
        The vendors’ own pages, on the date shown. Products change: check before
        you decide.
      </p>
      <ul>
        {others.map((product) => (
          <li key={product.id}>
            <b>{product.name}</b> (checked{" "}
            <time dateTime={product.reviewed}>
              {formatDate(product.reviewed)}
            </time>
            ):{" "}
            {product.sources.map((source, index) => (
              <span key={source.url}>
                {index > 0 ? ", " : null}
                <a href={source.url} rel="noopener nofollow">
                  {source.label}
                </a>
              </span>
            ))}
          </li>
        ))}
      </ul>
    </section>
  );
}
