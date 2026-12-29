import {
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  Boxes,
  Columns3,
  MessagesSquare,
} from "lucide-react";
import Link from "next/link";
import { ThemeSwitch } from "fumadocs-ui/layouts/shared/slots/theme-switch";

import { CopyButton } from "@lictory/docs/components/copy";
import { HomeSearch } from "@lictory/docs/components/home-search";
import { LegalLinks } from "@lictory/docs/components/legal-links";
import { ThemedDots } from "@lictory/docs/components/themed-dots";
import { Wordmark } from "@lictory/docs/components/wordmark";
import { art } from "@lictory/docs/lib/art";
import { agentPrompt, contents, parts, starts } from "@lictory/docs/lib/home";
import { site } from "@lictory/docs/lib/site";
import book from "@lictory/ui/dots/book.webp";
import bookPhone from "@lictory/ui/dots/book-phone.webp";
import agentWhite from "@lictory/ui/dots/docs-agent-dark.webp";
import bookDark from "@lictory/ui/dots/docs-book-dark.webp";
import bookDarkPhone from "@lictory/ui/dots/docs-book-dark-phone.webp";
import promptArt from "@lictory/ui/dots/docs-prompt.webp";
import { Dots } from "@lictory/ui/dots/dots";

const icons = {
  Work: Columns3,
  Spaces: BookOpen,
  Channels: MessagesSquare,
  Factory: Boxes,
};

/** Under the search field, or on a phone after the four parts. */
function Starts({ place }: { place: "desktop" | "phone" }) {
  return (
    <ul className="docs-starts" data-place={place}>
      {starts.map(({ title, href }) => (
        <li key={href}>
          <Link href={href}>
            {title} <ArrowRight aria-hidden="true" />
          </Link>
        </li>
      ))}
    </ul>
  );
}

/** The documentation's front page: what to do, not what Lictory is. */
export function Home() {
  return (
    <div className="docs-home">
      <header className="docs-home-bar">
        <Link href="/">
          <Wordmark />
        </Link>
        <nav aria-label="Lictory">
          <Link href="/self-hosting/install">Install</Link>
          <a href={site.repository}>
            GitHub <ArrowUpRight aria-hidden="true" />
          </a>
          <ThemeSwitch />
        </nav>
      </header>
      <main id="nd-page">
        <div className="docs-ask">
          <h1 className="site-display">What do you want to do?</h1>
          <HomeSearch />
          <ThemedDots
            light={book}
            lightPhone={bookPhone}
            dark={bookDark}
            darkPhone={bookDarkPhone}
            alt="An open book held in one hand."
            className="docs-book"
          />
          <Starts place="desktop" />
        </div>
        <div className="docs-parts">
          {parts.map(({ title, links }) => {
            const Icon = icons[title];
            return (
              <section key={title}>
                <h2 className="site-display">
                  <Icon aria-hidden="true" /> {title}
                </h2>
                <ul>
                  {links.map((link) => (
                    <li key={link.href}>
                      <Link href={link.href}>
                        {link.title} <ArrowRight aria-hidden="true" />
                      </Link>
                    </li>
                  ))}
                </ul>
              </section>
            );
          })}
        </div>
        <Starts place="phone" />
        <section className="docs-prompt" aria-labelledby="prompt-title">
          <div>
            <h2 id="prompt-title" className="site-display">
              Let your agent set it up.
            </h2>
            <p id="agent-prompt">{agentPrompt}</p>
            <CopyButton from="agent-prompt" done="Prompt copied">
              Copy prompt
            </CopyButton>
          </div>
          <Dots art={promptArt} phone={agentWhite} alt={art.agent.alt} />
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
      </main>
      <footer>
        <LegalLinks />
      </footer>
    </div>
  );
}
