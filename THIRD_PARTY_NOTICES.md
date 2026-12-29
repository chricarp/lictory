# Third-party materials

Lictory's original code is offered under the root MIT license. Third-party
materials retain their own licenses; that license does not relicense them.
On 28 October 2026, Christian Carpinelli confirmed that the original Lictory
code and artwork were created by him, without employer/client/contractor or
purchased-material exceptions. This is the owner's declaration, not an audit
of third-party dependencies or a guarantee of copyright in generated artwork.

## Materials distributed as source

| Material                             | Location          | Upstream and retained terms                                                        |
| ------------------------------------ | ----------------- | ---------------------------------------------------------------------------------- |
| UI primitives adapted through shadcn | `packages/ui/src` | [shadcn/ui](https://github.com/shadcn-ui/ui), [MIT notice](LICENSES/shadcn-ui.txt) |

The engine image that sessions run in, and the page of their live workspace, are
built from [T3 Code](https://github.com/pingdotgg/t3code) (MIT) at the commit in
`engine/upstream.json`. Its source is not in this repository. The image keeps its
license, and the workspace shows it under **Notices**.

Third-party agent skills are not vendored. `skills-lock.json` records their
sources and content fingerprints so they can be restored locally with the skills
CLI; see [agent setup](docs/operations/development.md#agents).
The app verification skill is project-specific original material.

## Fonts and icons shipped through dependencies

The UI uses Geist and Geist Mono through `@fontsource-variable/geist` and
`@fontsource-variable/geist-mono`, under the SIL Open Font License 1.1. Preserve
the [Geist](LICENSES/geist.txt) and [Geist Mono](LICENSES/geist-mono.txt) notices
when distributing the font files; keep the reserved font-name terms intact.

The websites are set in
[Hanken Grotesk](https://github.com/marcologous/hanken-grotesk), under the SIL
Open Font License 1.1. The Latin subset (from
`@fontsource-variable/hanken-grotesk`) is
`packages/ui/src/fonts/hanken-grotesk-latin-wght.woff2`, and its 600 weight, for
social cards, `hanken-grotesk-latin-600.woff` (from `@fontsource/hanken-grotesk`
5.2.8); preserve the [notice](LICENSES/hanken-grotesk.txt).

Lucide React supplies icons and contains ISC and Feather-derived MIT notices.
The complete installed notice is retained in [LICENSES/lucide.txt](LICENSES/lucide.txt).
Other bundled dependencies also have notice obligations: generate a report for
the exact installed build rather than assuming this short inventory is exhaustive.

## Pictures on the websites

The dot pictures in `packages/ui/src/dots`, and their copies for social cards in
`apps/marketing/src/lib/card-art`, are drawn by our own code from two kinds of
source.

Photographs of The Metropolitan Museum of Art, Open Access, under
[CC0](https://creativecommons.org/publicdomain/zero/1.0/). It asks for no
credit; the list is here so that the sources can be found again.

| Picture                                     | Work                                                                             | Reference                    |
| ------------------------------------------- | -------------------------------------------------------------------------------- | ---------------------------- |
| Every other hand and arm                    | Auguste Rodin, studies of hands                                                  | Files DP368639, DP-12973-001 |
|                                             | Auguste Rodin, _Meditation_                                                      | File 217679                  |
| `clasp`                                     | Harriet Goodhue Hosmer, _Clasped Hands of Robert and Elizabeth Barrett Browning_ | Object 11156                 |
| `scroll`                                    | _Marble left hand holding a scroll_                                              | Object 251036                |
| `scale`                                     | Henry N. Hooper and Company, _Balance scale_                                     | Object 629597                |
| `docs-agent`, `docs-prompt`, `docs-factory` | _Left-Hand Duelling Gauntlet_                                                    | File DP-12881-034            |
| `docs-start`                                | _Surveyor's Compass_                                                             | File 238384                  |
| `docs-inbox`                                | _Church Bell_                                                                    | File 223720                  |
| `docs-people`                               | _Palace key_                                                                     | File 12104                   |
| `docs-search`                               | _Magnifying Glass_                                                               | File 255262                  |

Files are named as on Wikimedia Commons; objects are numbers of the museum's
collection.

Four photographs made with an image generator: `grip`, `place`, `server` and
`book`. `docs-specifications` and `docs-channels` are drawn from `grip`,
`docs-host` and `docs-code` from `server`, `docs-book-dark` and `docs-spaces`
from `book`. The `river` pictures have no source: code draws them.

## Dependency and artifact review

After `bun install --frozen-lockfile`, run:

```sh
bun run licenses:report /tmp/lictory-licenses
```

This writes `inventory.json` with portable package/version/license metadata,
notice hashes and the lockfile hash, plus `THIRD_PARTY_NOTICES.txt` with the
installed packages' notice text. It performs no registry lookups. Reports stay
outside Git; retain the appropriate report with release evidence and review
which notices must accompany each distributed artifact.

The report covers installed development and runtime packages on that platform.
It does not establish license compatibility or cover uninstalled OS/CPU variants,
container OS packages, vendored source, or separately obtained service images.
A package with metadata but no included license file is explicitly flagged;
obtain its matching upstream notice before distributing it. Do not assume
metadata alone satisfies its terms. Keep notices in traced/bundled artifacts
where the build removes the original `node_modules` files.

The initial installed macOS ARM64 tree includes these cases for artifact review:

- Geist fonts: OFL-1.1; caniuse-lite data: CC-BY-4.0.
- elkjs: EPL-2.0. beautiful-mermaid (MIT) uses it to lay out the documentation's
  diagrams while the site builds; the site ships only the drawings.
- lightningcss, axe-core and @postgresql-typed/oids: MPL-2.0 declarations.
- sharp's libvips binary package: LGPL-3.0-or-later declaration, including its
  own dependencies. [sharp documents these dependencies](https://sharp.pixelplumbing.com/).
  Its installed binary package does not include a license text file. Trace the
  actual shipped binary, preserve the relevant notices and source/relinking
  obligations as applicable before distributing images containing it.

These declarations do not make all Lictory code copyleft, nor do they prove
that any particular artifact is compliant. The release's Linux variants and
OS layers need their own inventory. Avoid presenting this as a complete SBOM.
