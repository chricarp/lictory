import { useId, useState } from "react";
import { ChevronDown } from "lucide-react";
import type {
  SpaceAccessMode,
  SpacePublishing,
} from "@lictory/core/contracts/protocol";
import { paths } from "@lictory/core/lib/paths";
import { cn } from "@lictory/core/lib/utils";
import {
  Collapsible,
  CollapsiblePanel,
  CollapsibleTrigger,
} from "@ui-sdk/react/collapsible";
import { Input as InputPrimitive } from "@ui-sdk/react/input";
import { Textarea as TextareaPrimitive } from "@ui-sdk/react/textarea";
import { Button } from "@lictory/ui/button";
import { Input } from "@lictory/ui/input";
import { useRouter } from "@lictory/platform/lib/navigation";
import { slugPattern, suggestSlug } from "@lictory/platform/data/spaces";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import {
  Dialog,
  Field,
  SegmentedChoice,
} from "@lictory/platform/components/spaces/dialog";
import {
  HomeFields,
  IconPicker,
  homeChoice,
  type HomeChoice,
} from "@lictory/platform/components/spaces/space-fields";
import {
  homeOf,
  inheritedAccess,
  publishingDescriptions,
} from "@lictory/platform/components/spaces/space-meta";
import type { CreateSpaceDefaults } from "@lictory/platform/components/spaces/store";
import { errorText, tr, trc } from "@lictory/core/i18n/text";

// Name first; everything else has a sensible default, summarized in one
// line ("Northwind · everyone can edit · direct publishing") that opens to
// change it. The space exists once
// the server confirms it (access is never predicted), then it opens.
export function CreateSpaceDialog({
  defaults,
  onClose,
}: {
  defaults: CreateSpaceDefaults;
  onClose: () => void;
}) {
  const { organization, directory, mutateConfirmed } = useWorkspace();
  const router = useRouter();
  const ids = {
    name: useId(),
    slug: useId(),
    description: useId(),
    access: useId(),
  };
  const [showAccess, setShowAccess] = useState(false);
  const [showAddress, setShowAddress] = useState(false);
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [slugEdited, setSlugEdited] = useState(false);
  const [description, setDescription] = useState("");
  const [icon, setIcon] = useState<string | null>(null);
  const [home, setHome] = useState<HomeChoice>(() =>
    homeChoice(defaults.projectId ?? null, defaults.teamId ?? null),
  );
  const [accessMode, setAccessMode] = useState<SpaceAccessMode>("inherited");
  const [publishing, setPublishing] = useState<SpacePublishing>("direct");
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState(false);
  const handle = slugEdited ? slug : suggestSlug(name);
  const homeInfo = homeOf(
    { projectId: home.projectId, teamId: home.teamId },
    directory,
    organization.name,
  );
  const summary = [
    homeInfo.label,
    accessMode === "restricted"
      ? tr("only people you add")
      : homeInfo.kind === "organization"
        ? tr("everyone can edit")
        : homeInfo.closed && homeInfo.kind === "project"
          ? tr("members edit")
          : homeInfo.closed
            ? tr("team edits, project members view")
            : tr("members edit, everyone else views"),
    publishing === "direct"
      ? tr("direct publishing")
      : tr("reviewed publishing"),
  ].join(" · ");
  const homeIncomplete =
    (home.kind !== "organization" && !home.projectId) ||
    (home.kind === "team" && !home.teamId);
  const handleValid = slugPattern.test(handle);
  const ready = name.trim().length > 0 && handleValid && !homeIncomplete;
  const submit = async () => {
    if (!ready || pending) return;
    setPending(true);
    setError(undefined);
    try {
      await mutateConfirmed({
        type: "createSpace",
        spaceId: crypto.randomUUID(),
        name: name.trim(),
        slug: handle,
        description: description.trim() || undefined,
        icon: icon ?? undefined,
        home:
          home.kind === "organization"
            ? {}
            : home.kind === "project"
              ? { projectId: home.projectId! }
              : { projectId: home.projectId!, teamId: home.teamId! },
        accessMode,
        publishing,
      });
      onClose();
      router.push(paths.space(organization.slug, handle));
    } catch (e) {
      setError(errorText(e, tr("The space was not created.")));
      setPending(false);
    }
  };
  return (
    <Dialog
      title={tr("New space")}
      onClose={onClose}
      onSubmit={() => void submit()}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {tr("Cancel")}
          </Button>
          <Button type="submit" disabled={!ready || pending}>
            {pending ? tr("Creating…") : tr("Create space")}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="space-y-1.5">
          <label htmlFor={ids.name} className="block text-xs font-medium">
            {tr("Name")}
          </label>
          <div className="flex items-center gap-2">
            <IconPicker value={icon} onChange={setIcon} />
            <Input
              id={ids.name}
              data-autofocus
              value={name}
              maxLength={120}
              onChange={(e) => setName(e.target.value)}
              placeholder={tr("e.g. Payments handbook")}
              autoComplete="off"
              className="border-foreground/15"
            />
          </div>
          {/* The address follows the name until someone edits it; it is
              shown only when asked for (hovering or focusing the link
              previews it). */}
          {showAddress ? (
            <div className="space-y-1.5 pt-1.5">
              <label htmlFor={ids.slug} className="block text-xs font-medium">
                {tr("Address")}
              </label>
              <div className="flex h-10 items-center rounded-lg border border-input bg-card text-[15px] shadow-xs transition-[border-color,box-shadow] duration-150 focus-within:border-primary/60 focus-within:ring-3 focus-within:ring-primary/10 has-[[aria-invalid=true]]:border-destructive/60 touch:text-base">
                <span
                  aria-hidden
                  className="max-w-[45%] shrink-0 truncate pl-3.5 text-muted-foreground"
                >
                  {`/${organization.slug}/spaces/`}
                </span>
                <InputPrimitive
                  id={ids.slug}
                  autoFocus
                  value={handle}
                  maxLength={60}
                  onChange={(e) => {
                    setSlugEdited(true);
                    setSlug(e.target.value.toLowerCase());
                  }}
                  placeholder={tr("e.g. payments-handbook")}
                  autoComplete="off"
                  spellCheck={false}
                  aria-invalid={handle !== "" && !handleValid}
                  aria-describedby={`${ids.slug}-hint`}
                  className="h-full min-w-0 flex-1 bg-transparent pr-3.5 outline-none placeholder:text-placeholder"
                />
              </div>
              <p
                id={`${ids.slug}-hint`}
                className={cn(
                  "text-xs",
                  handle && !handleValid
                    ? "text-destructive"
                    : "text-muted-foreground",
                )}
              >
                {handle && !handleValid
                  ? tr("Use lowercase letters, digits and single hyphens.")
                  : tr("Changing it later breaks links to the space.")}
              </p>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setShowAddress(true)}
              aria-label={tr("Customize address")}
              aria-describedby={`${ids.slug}-preview`}
              className="group/address flex max-w-full min-w-0 items-center gap-2 rounded-sm text-xs focus-ring outline-none"
            >
              <span className="shrink-0 font-medium text-muted-foreground underline decoration-muted-foreground/40 underline-offset-2 group-hover/address:text-foreground group-hover/address:decoration-foreground/60">
                {tr("Customize address")}
              </span>
              <span
                id={`${ids.slug}-preview`}
                className="min-w-0 truncate text-muted-foreground opacity-0 transition-opacity duration-150 ease-out group-hover/address:opacity-100 group-focus-visible/address:opacity-100"
              >
                {`/${organization.slug}/spaces/`}
                {handle || "…"}
              </span>
            </button>
          )}
        </div>
        <Field label={tr("Description")} htmlFor={ids.description} optional>
          <TextareaPrimitive
            id={ids.description}
            value={description}
            maxLength={2000}
            rows={2}
            onChange={(e) => setDescription(e.target.value)}
            placeholder={tr("What belongs in this space?")}
            className="w-full resize-y rounded-lg border border-input bg-card px-3.5 py-2 text-[13px] shadow-xs outline-none placeholder:text-muted-foreground focus:border-primary/60 focus:ring-3 focus:ring-primary/10 touch:text-base"
          />
        </Field>
        <Collapsible
          open={showAccess}
          onOpenChange={setShowAccess}
          render={<section aria-labelledby={ids.access} />}
          className="overflow-hidden rounded-xl ring-1 ring-foreground/10 ring-inset"
        >
          <CollapsibleTrigger className="flex w-full items-center gap-3 px-3.5 py-2.5 text-left focus-ring-inset outline-none after:content-none hover:bg-muted/50">
            <span className="min-w-0 flex-1">
              <span
                id={ids.access}
                className="block text-xs font-medium text-foreground"
              >
                {tr("Access & publishing")}
              </span>
              <span className="mt-0.5 block truncate text-[13px] text-muted-foreground">
                {summary}
              </span>
            </span>
            <span className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-foreground">
              {showAccess ? tr("Hide") : tr("Configure")}
              <ChevronDown
                aria-hidden
                className={cn(
                  "size-3.5 text-muted-foreground motion-safe:transition-transform motion-safe:duration-150 motion-safe:ease-out",
                  showAccess && "rotate-180",
                )}
              />
            </span>
          </CollapsibleTrigger>
          <CollapsiblePanel
            keepMounted
            className="space-y-4 border-t bg-muted/30 px-3.5 py-3.5 text-[length:inherit] leading-[inherit] text-inherit"
          >
            <HomeFields value={home} onChange={setHome} />
            <SegmentedChoice
              label={tr("Access")}
              name="space-access"
              value={accessMode}
              onChange={setAccessMode}
              options={[
                {
                  value: "inherited",
                  label: tr("Inherited"),
                  description: inheritedAccess(homeInfo, organization.name),
                },
                {
                  value: "restricted",
                  label: tr("Restricted"),
                  description: tr("Only people you add. You get edit access."),
                },
              ]}
            />
            <SegmentedChoice
              label={trc("noun", "Publishing")}
              name="space-publishing"
              value={publishing}
              onChange={setPublishing}
              options={[
                {
                  value: "direct",
                  label: trc("publishing", "Direct"),
                  description: tr(publishingDescriptions.direct),
                },
                {
                  value: "reviewed",
                  label: trc("publishing", "Reviewed"),
                  description: tr(publishingDescriptions.reviewed),
                },
              ]}
            />
          </CollapsiblePanel>
        </Collapsible>
        {error && (
          <p role="alert" className="text-xs text-destructive">
            {error}
          </p>
        )}
      </div>
    </Dialog>
  );
}
