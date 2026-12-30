import { useState } from "react";
import { useRouter } from "@lictory/platform/lib/navigation";
import { ArrowLeft, ArrowRight } from "lucide-react";
import {
  OnboardingFrame,
  OnboardingHeading,
} from "@lictory/platform/components/workspace/onboarding-frame";
import { seedSetupDraft } from "@lictory/platform/components/workspace/onboarding-draft";
import { authClient } from "@lictory/platform/lib/auth-client";
import { Button } from "@lictory/ui/button";
import { DotArt } from "@lictory/ui/dot-art";
import { framePictureClass } from "@lictory/platform/components/auth/auth-layout";
import { Input } from "@lictory/ui/input";
import { suggestKey } from "@lictory/core/lib/work-items";
import {
  normalizeOrganizationHandle,
  organizationHandleError,
  suggestOrganizationHandle,
} from "@lictory/core/lib/organization-handles";
import {
  OrganizationHandleField,
  useOrganizationHandle,
} from "@lictory/platform/components/workspace/organization-handle-field";
import type { ProjectVisibility } from "@lictory/core/contracts/protocol";
import { formValue } from "@lictory/core/lib/utils";
import { paths } from "@lictory/core/lib/paths";
import {
  cleanKey,
  CreateProject,
  keyPattern,
  ProjectFields,
} from "@lictory/platform/components/workspace/create-project";
import { tr, errorText } from "@lictory/core/i18n/text";

/** Shown to a person who has no active project here. */
export function Onboarding({ canCreate = true }: { canCreate?: boolean }) {
  return (
    <OnboardingFrame>
      <DotArt kind="proposal" className={framePictureClass} />
      <OnboardingHeading
        title={
          canCreate ? tr("Add a project") : tr("You’re not in a project yet")
        }
      >
        {canCreate
          ? tr(
              "Starts with the default workflow and the Product, Engineering and QA disciplines.",
            )
          : tr("An administrator adds you to one.")}
      </OnboardingHeading>
      {canCreate && <CreateProject />}
    </OnboardingFrame>
  );
}

export function CreateOrganization({
  userId,
  onBack,
}: {
  userId?: string;
  // Back to the choice before this step, on the same row as Continue (as
  // in every later step), so the buttons never move between steps.
  onBack?: () => void;
}) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [handle, setHandle] = useState<string | null>(null);
  const handleValue = handle ?? suggestOrganizationHandle(name);
  const handleStatus = useOrganizationHandle(handleValue);
  const [project, setProject] = useState("");
  const [key, setKey] = useState("");
  const [visibility, setVisibility] = useState<ProjectVisibility>("members");
  const [touched, setTouched] = useState(false);
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState(false);
  const effectiveKey = touched ? key : suggestKey(project);
  return (
    <form
      className="space-y-6"
      onSubmit={async (e) => {
        e.preventDefault();
        // Read the DOM values: they are correct even if typing began before hydration.
        const data = new FormData(e.currentTarget);
        const submitted = (formValue(data, "organization") || name).trim();
        const projectName = (formValue(data, "name") || project).trim();
        const projectKey = cleanKey(formValue(data, "key") || effectiveKey);
        if (!submitted || !projectName || !keyPattern.test(projectKey)) return;
        setPending(true);
        setError(undefined);
        try {
          const result = await authClient.organization.create({
            name: submitted,
            slug: normalizeOrganizationHandle(
              formValue(data, "organizationHandle"),
            ),
          });
          if (result.error)
            throw new Error(organizationHandleError(result.error));
          // The project is created with the rest of setup, in one transaction.
          if (userId)
            seedSetupDraft(userId, result.data.id, {
              name: projectName,
              key: projectKey,
              visibility,
            });
          router.push(paths.org(result.data.slug));
        } catch (err) {
          setError(
            errorText(err, tr("Could not create organization. Try again.")),
          );
          setPending(false);
        }
      }}
    >
      <label className="block text-sm font-medium">
        {tr("Organization")}
        <Input
          name="organization"
          className="mt-2"
          value={name}
          onChange={(e) => setName(e.target.value)}
          required
          maxLength={120}
          placeholder={tr("e.g. Acme Inc.")}
          autoComplete="organization"
          autoFocus
        />
      </label>
      <OrganizationHandleField
        value={handleValue}
        onChange={setHandle}
        status={handleStatus}
        disabled={pending}
      />
      <ProjectFields
        name={project}
        projectKey={effectiveKey}
        autoFocus={false}
        onName={setProject}
        onKey={(k) => {
          setTouched(true);
          setKey(k);
        }}
        visibility={visibility}
        onVisibility={setVisibility}
      />
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {/* Where every later setup step keeps its Back and Continue. */}
      <div className="flex items-center justify-between gap-3 pt-4">
        {onBack && (
          <Button
            type="button"
            variant="ghost"
            size="lg"
            className="-ml-3"
            onClick={onBack}
          >
            <ArrowLeft className="size-4" />
            {tr("Back")}
          </Button>
        )}
        <Button
          type="submit"
          size="lg"
          className="ml-auto"
          disabled={
            pending ||
            handleStatus.blocked ||
            !name.trim() ||
            !project.trim() ||
            !keyPattern.test(effectiveKey)
          }
        >
          {pending ? tr("Creating…") : tr("Continue")}
          {!pending && <ArrowRight className="size-4" />}
        </Button>
      </div>
    </form>
  );
}
