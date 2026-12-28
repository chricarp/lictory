import Link from "next/link";

import { CopyButton } from "@lictory/docs/components/copy";
import { HomeSearch } from "@lictory/docs/components/home-search";
import { agentPrompt, contents, starts } from "@lictory/docs/lib/home";
import { Scene } from "@lictory/ui/scenes/scene";

/** The documentation's front page: what to do, not what Lictory is. */
export function Home() {
  return (
    <div className="docs-home not-prose">
      <header className="docs-banner">
        <div className="docs-banner-text">
          <h1 className="site-display">What do you want to do?</h1>
          <HomeSearch />
        </div>
        <Scene name="line" field="orange" />
      </header>
      <div className="docs-home-body">
        <ul className="docs-starts">
          {starts.map(({ title, text, href, scene }) => (
            <li key={href}>
              <Link href={href}>
                <span className="docs-plate">
                  <Scene name={scene} />
                </span>
                <strong>{title}</strong>
                <span>{text}</span>
              </Link>
            </li>
          ))}
        </ul>
        <section className="docs-prompt" aria-labelledby="prompt-title">
          <div>
            <h2 id="prompt-title">Let your agent set it up</h2>
            <p>
              <code>{agentPrompt}</code>
            </p>
          </div>
          <CopyButton text={agentPrompt} done="Prompt copied">
            Copy prompt
          </CopyButton>
        </section>
        <div className="docs-contents">
          {contents().map(({ title, pages }) => (
            <section key={title}>
              <h2>{title}</h2>
              <ul>
                {pages.map(({ url, data }) => (
                  <li key={url}>
                    <Link href={url} prefetch={false}>
                      {data.title}
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}
