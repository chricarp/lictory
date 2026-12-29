import type { StaticImageData } from "next/image";

import agent from "@lictory/ui/dots/docs-agent.webp";
import agentDark from "@lictory/ui/dots/docs-agent-dark.webp";
import channels from "@lictory/ui/dots/docs-channels.webp";
import channelsDark from "@lictory/ui/dots/docs-channels-dark.webp";
import code from "@lictory/ui/dots/docs-code.webp";
import codeDark from "@lictory/ui/dots/docs-code-dark.webp";
import factory from "@lictory/ui/dots/docs-factory.webp";
import factoryDark from "@lictory/ui/dots/docs-factory-dark.webp";
import host from "@lictory/ui/dots/docs-host.webp";
import hostDark from "@lictory/ui/dots/docs-host-dark.webp";
import inbox from "@lictory/ui/dots/docs-inbox.webp";
import inboxDark from "@lictory/ui/dots/docs-inbox-dark.webp";
import people from "@lictory/ui/dots/docs-people.webp";
import peopleDark from "@lictory/ui/dots/docs-people-dark.webp";
import search from "@lictory/ui/dots/docs-search.webp";
import searchDark from "@lictory/ui/dots/docs-search-dark.webp";
import spaces from "@lictory/ui/dots/docs-spaces.webp";
import spacesDark from "@lictory/ui/dots/docs-spaces-dark.webp";
import specifications from "@lictory/ui/dots/docs-specifications.webp";
import specificationsDark from "@lictory/ui/dots/docs-specifications-dark.webp";
import start from "@lictory/ui/dots/docs-start.webp";
import startDark from "@lictory/ui/dots/docs-start-dark.webp";

type Art = { light: StaticImageData; dark: StaticImageData; alt: string };

/**
 * One small dot picture for a section's first page: `<Art name="spaces" />`.
 * A bare hand is a person, the steel one an agent. The dark drawing is its
 * own: there the dots are the light, not the shadow. Sources and licenses:
 * THIRD_PARTY_NOTICES.md.
 */
export const art = {
  start: {
    light: start,
    dark: startDark,
    alt: "A surveyor's compass with its two sights raised.",
  },
  agent: {
    light: agent,
    dark: agentDark,
    alt: "A person's hand and the steel hand of an agent reach for each other.",
  },
  specifications: {
    light: specifications,
    dark: specificationsDark,
    alt: "A hand holds up a specification: a title, a text and three criteria to check.",
  },
  factory: {
    light: factory,
    dark: factoryDark,
    alt: "The steel hand of an agent hands over a sheet of changed code.",
  },
  spaces: {
    light: spaces,
    dark: spacesDark,
    alt: "An open book rests in a hand, its pages turning.",
  },
  search: {
    light: search,
    dark: searchDark,
    alt: "A magnifying glass.",
  },
  channels: {
    light: channels,
    dark: channelsDark,
    alt: "A hand holds up two messages, one answering the other.",
  },
  inbox: { light: inbox, dark: inboxDark, alt: "A bell." },
  code: {
    light: code,
    dark: codeDark,
    alt: "A hand plugs a cable into a computer.",
  },
  people: { light: people, dark: peopleDark, alt: "A large old key." },
  host: {
    light: host,
    dark: hostDark,
    alt: "A hand plugs a network cable into a small server.",
  },
} satisfies Record<string, Art>;

export type ArtName = keyof typeof art;
