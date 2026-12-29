import place from "@lictory/ui/dots/place.webp";
import placePhone from "@lictory/ui/dots/place-phone.webp";
import { Dots } from "@lictory/ui/dots/dots";
import {
  Breadcrumbs,
  PageHeading,
} from "@lictory/marketing/components/marketing/page";
import { partIcons, Tick } from "@lictory/marketing/components/marketing/views";
import {
  compareIndexPath,
  replacements,
  type Comparison,
} from "@lictory/marketing/content/comparisons";

/**
 * The first screen of a comparison: which parts of Lictory take the place of
 * the other product, and the Factory that a hand sets on top of them.
 */
export function CompareHero({ item }: { item: Comparison }) {
  return (
    <div className="site-width compare-hero">
      <Breadcrumbs
        items={[
          { name: "Lictory", href: "/" },
          { name: "Compare", href: compareIndexPath },
          { name: item.headline },
        ]}
      />
      <PageHeading title={item.headline} lead={item.intro} />
      <section
        aria-label={`What Lictory replaces of ${item.competitor}`}
        className="swap"
      >
        {/* The fingers go behind the Factory's bar, the thumb in front. */}
        <Dots art={place} phone={placePhone} first />
        <Dots art={place} phone={placePhone} first className="swap-thumb" />
        <div className="swap-factory">
          <h2>
            <partIcons.factory aria-hidden /> Factory
          </h2>
          <p>
            <b>Comes on top.</b> Coding agents build what you agreed, on
            machines you connect. People merge.
          </p>
          <ul aria-hidden>
            {["Forge", "Tester", "Reviewer"].map((name) => (
              <li key={name}>
                <i className="view-agent" data-name={name}>
                  {name[0]}
                </i>
                {name}
              </li>
            ))}
          </ul>
        </div>
        <ul className="swap-parts">
          {replacements(item).map(({ part, name, does, instead, from }) => {
            const Icon = partIcons[part];
            return (
              <li key={part} data-replaces={from ? true : undefined}>
                <h2>
                  <Icon aria-hidden /> {name}
                </h2>
                <p className="swap-from">
                  {from ? `Replaces ${from}` : `Can also replace ${instead}`}
                </p>
                <ul>
                  {does.map((line) => (
                    <li key={line}>
                      <Tick />
                      {line}
                    </li>
                  ))}
                </ul>
              </li>
            );
          })}
        </ul>
      </section>
    </div>
  );
}
