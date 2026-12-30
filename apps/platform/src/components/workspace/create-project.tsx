import { useId, useState } from "react";
import { Textarea } from "@ui-sdk/react/textarea";
import { useRouter } from "@lictory/platform/lib/navigation";
import { Button } from "@lictory/ui/button";
import { Input } from "@lictory/ui/input";
import { suggestKey } from "@lictory/core/lib/work-items";
import { formValue } from "@lictory/core/lib/utils";
import { paths } from "@lictory/core/lib/paths";
import type { ProjectVisibility } from "@lictory/core/contracts/protocol";
import { VisibilityChoice } from "@lictory/platform/components/workspace/project-visibility";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import { tr, errorText } from "@lictory/core/i18n/text";
import { rich } from "@lictory/core/i18n/rich";

// The project form, apart from the onboarding flow and its animations:
// organization settings show it too.
export const keyPattern = /^[A-Z][A-Z0-9]{1,9}$/;
export const cleanKey = (value: string) =>
  value
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .slice(0, 10);

/** Project name with its derived, editable item key, and who can see it. */
export function ProjectFields({
  name,
  projectKey,
  onName,
  onKey,
  visibility,
  onVisibility,
  autoFocus = true,
}: {
  name: string;
  projectKey: string;
  onName: (name: string) => void;
  onKey: (key: string) => void;
  visibility: ProjectVisibility;
  onVisibility: (visibility: ProjectVisibility) => void;
  autoFocus?: boolean;
}) {
  const id = useId();
  const sample = projectKey || tr("KEY");
  return (
    <div>
      <div className="grid grid-cols-[1fr_104px] gap-3">
        <label className="block text-sm font-medium">
          {tr("Project")}
          <Input
            name="name"
            className="mt-2"
            value={name}
            onChange={(e) => onName(e.target.value)}
            required
            maxLength={120}
            autoFocus={autoFocus}
            placeholder={tr("e.g. Payments")}
          />
        </label>
        <label className="block text-sm font-medium">
          {tr("Key")}
          <Input
            name="key"
            className="mt-2 font-mono uppercase placeholder:normal-case"
            value={projectKey}
            onChange={(e) => onKey(cleanKey(e.target.value))}
            pattern="[A-Z][A-Z0-9]{1,9}"
            maxLength={10}
            required
            placeholder={tr("e.g. PAY")}
            aria-describedby={id}
          />
        </label>
      </div>
      <p id={id} className="mt-2 text-xs text-muted-foreground">
        {rich("Work is numbered {first}, {second}. The key is permanent.", {
          first: <span className="font-mono text-foreground">{sample}-1</span>,
          second: <span className="font-mono text-foreground">{sample}-2</span>,
        })}
      </p>
      <div className="mt-4">
        <VisibilityChoice value={visibility} onChange={onVisibility} />
      </div>
    </div>
  );
}

// Projects start with the default workflow, every organization type and the
// Product, Engineering and QA disciplines; the creator becomes its admin.
export function CreateProject({
  onDone,
  withDescription = false,
  destination,
}: {
  onDone?: () => void;
  withDescription?: boolean;
  destination?: (key: string) => string;
}) {
  const router = useRouter();
  const { mutateConfirmed, organization } = useWorkspace();
  const [name, setName] = useState("");
  const [key, setKey] = useState("");
  const [description, setDescription] = useState("");
  const [visibility, setVisibility] = useState<ProjectVisibility>("members");
  const [touched, setTouched] = useState(false);
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState(false);
  const effectiveKey = touched ? key : suggestKey(name);
  return (
    <form
      className="space-y-6"
      onSubmit={async (e) => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        const submittedName = (formValue(data, "name") || name).trim();
        const submittedKey = cleanKey(formValue(data, "key") || effectiveKey);
        if (!submittedName || !keyPattern.test(submittedKey)) return;
        setPending(true);
        setError(undefined);
        try {
          await mutateConfirmed({
            type: "createProject",
            projectId: crypto.randomUUID(),
            name: submittedName,
            key: submittedKey,
            visibility,
            ...(description.trim() && { description: description.trim() }),
          });
          onDone?.();
          router.push(
            destination?.(submittedKey) ??
              paths.project(organization.slug, submittedKey),
          );
        } catch (err) {
          setError(errorText(err, tr("Could not create project.")));
        } finally {
          setPending(false);
        }
      }}
    >
      <ProjectFields
        name={name}
        projectKey={effectiveKey}
        onName={setName}
        onKey={(k) => {
          setTouched(true);
          setKey(k);
        }}
        visibility={visibility}
        onVisibility={setVisibility}
      />
      {withDescription && (
        <label className="block text-sm font-medium">
          {rich("Description <span>(optional)</span>", {
            span: (text) => (
              <span className="font-normal text-muted-foreground">{text}</span>
            ),
          })}
          <Textarea
            name="description"
            className="mt-2 block min-h-20 w-full rounded-lg border border-input bg-card px-3.5 py-2.5 text-[15px] shadow-[0_1px_2px_oklch(0_0_0/0.03)] transition-[border-color,box-shadow] duration-150 outline-none placeholder:text-placeholder focus:border-primary/60 focus:ring-3 focus:ring-primary/10 touch:text-base"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            maxLength={2000}
            placeholder={tr("What this product area covers")}
          />
        </label>
      )}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <Button type="submit" size="lg" disabled={pending}>
        {tr("Create project")}
      </Button>
    </form>
  );
}
