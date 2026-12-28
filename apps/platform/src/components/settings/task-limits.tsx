import { useState } from "react";
import { ListTree } from "lucide-react";
import { callCapability } from "@lictory/core/capabilities/client";
import type { TaskLimits } from "@lictory/core/factory/task-limits";
import { Button } from "@lictory/ui/button";
import { Input } from "@lictory/ui/input";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import {
  SettingsBody,
  SettingsSection,
} from "@lictory/platform/components/workspace/settings-section";
import { message, QueryState, useSettingsQuery } from "./factory-fields";
import { msg, tr, type Message } from "@lictory/core/i18n/text";

const fields = [
  [
    "total",
    msg("Tasks in total"),
    msg(
      "All tasks started under the lead, even after they finish. Set to 0 to turn this off.",
    ),
    0,
    100,
    20,
  ],
  [
    "parallel",
    msg("Open at once"),
    msg("Includes queued and waiting tasks. The lead doesn’t count."),
    1,
    50,
    10,
  ],
  [
    "depth",
    msg("Levels below the lead"),
    msg("At 1, only the lead can start tasks. At 2, its agents can too."),
    0,
    5,
    2,
  ],
  [
    "wakes",
    msg("Waits for results"),
    msg("How many times agents can release a machine and wait for tasks."),
    0,
    200,
    30,
  ],
  [
    "workMinutes",
    msg("Minutes of work"),
    msg(
      "Time across all machines, including the lead and retries. Budgets still apply.",
    ),
    5,
    10080,
    1440,
  ],
] as const satisfies readonly [
  keyof TaskLimits,
  Message,
  Message,
  number,
  number,
  number,
][];

export function OrganizationTaskLimits() {
  const { organization } = useWorkspace();
  const query = useSettingsQuery<{ limits: TaskLimits }>("getTaskLimits");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [saved, setSaved] = useState(false);
  const [draft, setDraft] = useState<Partial<Record<keyof TaskLimits, string>>>(
    {},
  );
  const limits = query.data?.limits;
  const values =
    limits &&
    fields.reduce(
      (next, [key]) => ({ ...next, [key]: Number(draft[key] ?? limits[key]) }),
      limits,
    );
  const changed =
    limits && values && fields.some(([key]) => limits[key] !== values[key]);
  async function save() {
    if (!values || !changed || busy) return;
    setBusy(true);
    setError(undefined);
    try {
      await callCapability("setTaskLimits", {
        organizationId: organization.id,
        limits: values,
      });
      setSaved(true);
      query.reload();
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <SettingsSection
      id="task-limits"
      icon={<ListTree />}
      title={tr("Task limits")}
      description={tr(
        "For each new lead and all the tasks it starts, including tasks started by those agents. Existing work keeps its limits.",
      )}
    >
      {limits ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <SettingsBody className="divide-y py-0">
            {fields.map(([key, label, help, min, max, initial]) => (
              <div
                key={key}
                className="flex items-center justify-between gap-4 py-3"
              >
                <div className="space-y-0.5">
                  <label
                    htmlFor={"limit-" + key}
                    className="text-[13px] font-medium"
                  >
                    {tr(label)}
                  </label>
                  <p
                    id={"hint-" + key}
                    className="text-xs leading-5 text-muted-foreground"
                  >
                    {tr(help)}
                  </p>
                </div>
                <div className="w-24 shrink-0 space-y-1 text-right">
                  <Input
                    id={"limit-" + key}
                    aria-describedby={"hint-" + key}
                    type="number"
                    inputMode="numeric"
                    min={min}
                    max={max}
                    required
                    disabled={busy}
                    value={draft[key] ?? String(limits[key])}
                    onChange={(e) => {
                      setDraft({ ...draft, [key]: e.target.value });
                      setSaved(false);
                      setError(undefined);
                    }}
                  />
                  <p className="text-xs text-muted-foreground">
                    {tr("Default {initial}", { initial })}
                  </p>
                </div>
              </div>
            ))}
          </SettingsBody>
          <SettingsBody className="flex flex-wrap items-center justify-end gap-2 border-t">
            {error && (
              <span role="alert" className="mr-auto text-xs text-destructive">
                {error}
              </span>
            )}
            {saved && (
              <span
                role="status"
                className="mr-auto text-xs text-muted-foreground"
              >
                {tr("Limits saved")}
              </span>
            )}
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={busy}
              onClick={() => {
                setDraft(
                  Object.fromEntries(
                    fields.map(([key, , , , , initial]) => [
                      key,
                      String(initial),
                    ]),
                  ),
                );
                setSaved(false);
                setError(undefined);
              }}
            >
              {tr("Restore defaults")}
            </Button>
            <Button
              type="submit"
              size="sm"
              disabled={!changed || busy || saved}
            >
              {tr("Save limits")}
            </Button>
          </SettingsBody>
        </form>
      ) : (
        <QueryState query={query} />
      )}
    </SettingsSection>
  );
}
