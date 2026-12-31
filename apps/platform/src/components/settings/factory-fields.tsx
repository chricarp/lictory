import {
  useEffect,
  useId,
  useState,
  type ComponentProps,
  type ReactNode,
} from "react";
import { callCapability } from "@lictory/core/capabilities/client";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import { InlineError } from "@lictory/platform/components/workspace/settings-section";
import { Button } from "@lictory/ui/button";
import { Dialog } from "@lictory/ui/dialog";
import {
  DropdownSelect,
  DropdownSelectOption,
} from "@lictory/ui/dropdown-select";
import { Input } from "@lictory/ui/input";
import { LoadingState } from "@lictory/ui/spinner";
import { errorText, tr } from "@lictory/core/i18n/text";

export function message(e: unknown) {
  return errorText(e, tr("The request failed. Try again."));
}

// Private settings are fetched on demand. A late answer must never be shown
// after switching organizations, projects or repositories.
export function useSettingsQuery<T>(
  name: string,
  input: Record<string, string | boolean | undefined> = {},
  enabled = true,
  // Reads again when it changes.
  version?: unknown,
) {
  const { organization, userId } = useWorkspace();
  const body = JSON.stringify({ ...input, organizationId: organization.id });
  const key = enabled ? JSON.stringify([userId, name, body]) : null;
  const [result, setResult] = useState<{
    key: string;
    revision: number;
    data?: T;
    error?: string;
  }>();
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    if (!key) return;
    let active = true;
    void callCapability<T>(
      name,
      JSON.parse(body) as Record<string, string | boolean>,
    ).then(
      (data) => {
        if (active) setResult({ key, revision, data });
      },
      (e: unknown) => {
        if (active) setResult({ key, revision, error: message(e) });
      },
    );
    return () => {
      active = false;
    };
  }, [name, key, body, revision, version]);
  return {
    ...(result?.key === key ? result : {}),
    pending: !!key && (result?.key !== key || result.revision !== revision),
    reload: () => setRevision((r) => r + 1),
  };
}

export function QueryState({
  query,
  label,
}: {
  query: { error?: string; reload: () => void };
  label?: string;
}) {
  return query.error ? (
    <div className="flex items-center gap-3">
      <InlineError>{query.error}</InlineError>
      <Button variant="secondary" size="sm" onClick={query.reload}>
        {tr("Try again")}
      </Button>
    </div>
  ) : (
    <LoadingState label={label ?? tr("Loading settings")} />
  );
}

export function Field({
  label,
  hint,
  error,
  ...props
}: ComponentProps<typeof Input> & {
  label: string;
  hint?: string;
  error?: string;
}) {
  const id = useId();
  return (
    <div className="min-w-0 space-y-1.5">
      <label htmlFor={id} className="block text-[13px] font-medium">
        {label}
      </label>
      <Input
        id={id}
        aria-invalid={!!error}
        aria-describedby={error || hint ? id + "-hint" : undefined}
        {...props}
      />
      {error ? (
        <InlineError id={id + "-hint"}>{error}</InlineError>
      ) : (
        hint && (
          <p id={id + "-hint"} className="text-xs text-muted-foreground">
            {hint}
          </p>
        )
      )}
    </div>
  );
}

export function Choice<T extends string>({
  label,
  value,
  options,
  placeholder,
  onChange,
  disabled,
}: {
  label: string;
  value: string;
  options: readonly { value: T; label: string }[];
  placeholder?: string;
  onChange: (value: T) => void;
  disabled?: boolean;
}) {
  const id = useId();
  return (
    <div className="min-w-0 space-y-1.5">
      <label htmlFor={id} className="block text-[13px] font-medium">
        {label}
      </label>
      <DropdownSelect
        size="lg"
        className="w-full"
        id={id}
        disabled={disabled}
        value={value}
        placeholder={placeholder}
        onValueChange={(v) => {
          const option = options.find((o) => o.value === v);
          if (option) onChange(option.value);
        }}
      >
        {options.map((o) => (
          <DropdownSelectOption key={o.value} value={o.value} label={o.label}>
            <span className="truncate">{o.label}</span>
          </DropdownSelectOption>
        ))}
      </DropdownSelect>
    </div>
  );
}

export function SettingsDialog({
  title,
  action,
  onClose,
  save,
  children,
  danger = false,
  disabled = false,
}: {
  title: string;
  action: string;
  onClose: () => void;
  save: () => Promise<void>;
  children: ReactNode;
  danger?: boolean;
  disabled?: boolean;
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();
  async function submit() {
    if (pending || disabled) return;
    setPending(true);
    setError(undefined);
    try {
      await save();
    } catch (e) {
      setError(message(e));
    } finally {
      setPending(false);
    }
  }
  return (
    <Dialog
      title={title}
      onClose={() => {
        if (!pending) onClose();
      }}
      onSubmit={() => void submit()}
      footer={
        <>
          {error && (
            <div className="w-full">
              <InlineError>{error}</InlineError>
            </div>
          )}
          <Button
            type="button"
            disabled={pending}
            variant="ghost"
            onClick={onClose}
          >
            {tr("Cancel")}
          </Button>
          <Button
            type="submit"
            variant={danger ? "danger" : "primary"}
            disabled={disabled || pending}
          >
            {pending ? tr("Working…") : action}
          </Button>
        </>
      }
    >
      <div className="space-y-4 text-[13px] leading-5 wrap-anywhere">
        {children}
      </div>
    </Dialog>
  );
}
