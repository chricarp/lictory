import type { Catalog } from "@lictory/core/i18n/text";
import common from "@lictory/core/i18n/it/common.json";
import account from "@lictory/core/i18n/it/account.json";
import agents from "@lictory/core/i18n/it/agents.json";
import channels from "@lictory/core/i18n/it/channels.json";
import code from "@lictory/core/i18n/it/code.json";
import domain from "@lictory/core/i18n/it/domain.json";
import factory from "@lictory/core/i18n/it/factory.json";
import intelligence from "@lictory/core/i18n/it/intelligence.json";
import items from "@lictory/core/i18n/it/items.json";
import review from "@lictory/core/i18n/it/review.json";
import settings from "@lictory/core/i18n/it/settings.json";
import shell from "@lictory/core/i18n/it/shell.json";
import spaces from "@lictory/core/i18n/it/spaces.json";
import usage from "@lictory/core/i18n/it/usage.json";

export const catalog: Catalog = {
  ...common,
  ...account,
  ...agents,
  ...channels,
  ...code,
  ...domain,
  ...factory,
  ...intelligence,
  ...items,
  ...review,
  ...settings,
  ...shell,
  ...spaces,
  ...usage,
};
