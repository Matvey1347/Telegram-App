"use client";

import { useEffect, useState } from "react";
import dynamic from "next/dynamic";
import { useForm } from "react-hook-form";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { KeyRound, UserRound } from "lucide-react";
import { AppShell } from "@/components/layout/app-shell";
import {
  Button,
  Card,
  ErrorState,
  FormError,
  FormField,
  Input,
  LoadingState,
  PageHeader,
} from "@/components/ui/primitives";
import { accountApi } from "@/lib/api";
import {
  accountKeys,
  authKeys,
  memberKeys,
} from "@/lib/query-keys";
import { useI18n } from "@/providers/i18n-provider";
import { AppearanceSettings } from "./appearance-settings";
import { PwaMetrics } from "./pwa-metrics";
import { localizedAccountError } from "@/lib/features/workspace/account-error";

const IconPicker = dynamic(() =>
  import("@/components/icons/icon-picker").then((module) => module.IconPicker),
);

type AccountTab = "profile" | "password";
type ProfileValues = {
  name: string;
  email: string;
};
type PasswordValues = {
  currentPassword: string;
  newPassword: string;
  confirmNewPassword: string;
};
export function AccountWorkspace() {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<AccountTab>("profile");
  const [profileError, setProfileError] = useState<unknown>(null);
  const [passwordError, setPasswordError] = useState<unknown>(null);
  const [avatarIconId, setAvatarIconId] = useState<string | null>(null);
  const account = useQuery({
    queryKey: accountKeys.me(),
    queryFn: accountApi.me,
  });
  const profileForm = useForm<ProfileValues>({
    values: {
      name: account.data?.name ?? "",
      email: account.data?.email ?? "",
    },
  });
  const passwordForm = useForm<PasswordValues>();

  useEffect(() => {
    if (!account.data) return;
    // Async account data hydrates controls outside react-hook-form.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setAvatarIconId(
      account.data.avatarIconId ?? account.data.avatarIcon?.id ?? null,
    );
  }, [account.data]);

  const updateProfile = useMutation({
    mutationFn: accountApi.updateMe,
    onSuccess: (updated) => {
      setProfileError(null);
      queryClient.setQueryData(accountKeys.me(), updated);
      void Promise.all([
        queryClient.invalidateQueries({ queryKey: authKeys.me() }),
        queryClient.invalidateQueries({ queryKey: accountKeys.shell() }),
        queryClient.invalidateQueries({ queryKey: memberKeys.members() }),
      ]);
    },
    onError: setProfileError,
  });
  const updatePassword = useMutation({
    mutationFn: accountApi.updatePassword,
    onSuccess: () => {
      setPasswordError(null);
      passwordForm.reset();
    },
    onError: setPasswordError,
  });

  function renderProfile() {
    return account.data ? (
      <ProfileForm
        data={account.data}
        form={profileForm}
        avatarIconId={avatarIconId}
        setAvatarIconId={setAvatarIconId}
        error={
          profileError
            ? localizedAccountError(
                profileError,
                t,
                "account.errors.updateProfile",
              )
            : ""
        }
        pending={updateProfile.isPending}
        onSubmit={(values) =>
          updateProfile.mutate({
            name: values.name,
            email: values.email,
            avatarIconId,
          })
        }
      />
    ) : null;
  }
  function renderPassword() {
    return (
      <PasswordForm
        form={passwordForm}
        error={
          passwordError
            ? localizedAccountError(
                passwordError,
                t,
                "account.errors.updatePassword",
              )
            : ""
        }
        pending={updatePassword.isPending}
        onSubmit={(values) =>
          updatePassword.mutate({
            currentPassword: values.currentPassword,
            newPassword: values.newPassword,
          })
        }
      />
    );
  }

  return (
    <AppShell>
      <PageHeader
        title={t("account.page.title")}
        subtitle={t("account.page.subtitle")}
      />
      <div
        className="mb-4 inline-flex w-full rounded-xl border border-neutral-800 bg-neutral-900/60 p-1 sm:w-auto"
        role="tablist"
        aria-label={t("account.sections")}
      >
        <Tab
          active={tab === "profile"}
          onClick={() => setTab("profile")}
          icon={<UserRound size={16} />}
          label={t("account.tabs.profile")}
        />
        <Tab
          active={tab === "password"}
          onClick={() => setTab("password")}
          icon={<KeyRound size={16} />}
          label={t("account.tabs.password")}
        />
      </div>
      {account.isError && !account.data ? (
        <Card className="max-w-3xl space-y-3">
          <ErrorState text={t("account.errors.loadProfile")} />
          <Button variant="secondary" onClick={() => void account.refetch()}>
            {t("account.actions.retry")}
          </Button>
        </Card>
      ) : account.isLoading || !account.data ? (
        <LoadingState />
      ) : tab === "profile" ? (
        <>
          {renderProfile()}
          <AppearanceSettings />
          <PwaMetrics />
        </>
      ) : (
        renderPassword()
      )}
    </AppShell>
  );
}

function ProfileForm({
  data,
  form,
  avatarIconId,
  setAvatarIconId,
  error,
  pending,
  onSubmit,
}: {
  data: Awaited<ReturnType<typeof accountApi.me>>;
  form: ReturnType<typeof useForm<ProfileValues>>;
  avatarIconId: string | null;
  setAvatarIconId: (id: string | null) => void;
  error: string;
  pending: boolean;
  onSubmit: (values: ProfileValues) => void;
}) {
  const { t } = useI18n();
  const [iconPending, setIconPending] = useState(false);
  return (
    <Card className="max-w-3xl">
      <form className="space-y-5" onSubmit={form.handleSubmit(onSubmit)}>
        <div className="flex items-center gap-3 border-b border-neutral-800 pb-4">
          <IconPicker
            compact
            iconId={avatarIconId}
            icon={data.avatarPresentation}
            onChange={setAvatarIconId}
            onPendingChange={setIconPending}
            iconOnly
            ariaLabel={t("account.avatar.change")}
            className="!h-14 !w-14 !overflow-hidden !rounded-xl !border-neutral-700 !bg-neutral-950 text-xl"
            iconClassName="!h-full !w-full !rounded-xl !border-0 !bg-transparent"
          />
          <div>
            <p className="font-medium text-white">
              {t("account.avatar.title")}
            </p>
            <p className="text-xs text-neutral-500">
              {t("account.avatar.description")}
            </p>
          </div>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField
            label={t("account.fields.name")}
            required
            error={
              form.formState.errors.name
                ? t("account.validation.required")
                : undefined
            }
          >
            <Input
              aria-label={t("account.fields.name")}
              autoComplete="name"
              {...form.register("name", { required: true })}
            />
          </FormField>
          <FormField
            label={t("account.fields.email")}
            required
            error={
              form.formState.errors.email
                ? t("account.validation.required")
                : undefined
            }
          >
            <Input
              aria-label={t("account.fields.email")}
              type="email"
              autoComplete="email"
              {...form.register("email", { required: true })}
            />
          </FormField>
        </div>
        <FormError message={error} />
        <div className="flex justify-end">
          <Button type="submit" disabled={pending || iconPending}>
            {pending ? t("account.actions.saving") : t("account.actions.save")}
          </Button>
        </div>
      </form>
    </Card>
  );
}

function PasswordForm({
  form,
  error,
  pending,
  onSubmit,
}: {
  form: ReturnType<typeof useForm<PasswordValues>>;
  error: string;
  pending: boolean;
  onSubmit: (values: PasswordValues) => void;
}) {
  const { t } = useI18n();
  const passwordToggleLabels = {
    show: t("account.password.show"),
    hide: t("account.password.hide"),
  };
  return (
    <Card className="max-w-3xl">
      <div className="mb-5">
        <h3 className="font-semibold">{t("account.password.title")}</h3>
        <p className="mt-1 text-sm text-neutral-500">
          {t("account.password.description")}
        </p>
      </div>
      <form className="space-y-4" onSubmit={form.handleSubmit(onSubmit)}>
        <FormField
          label={t("account.password.current")}
          required
          error={
            form.formState.errors.currentPassword
              ? t("account.validation.required")
              : undefined
          }
        >
          <Input
            type="password"
            aria-label={t("account.password.current")}
            passwordToggleLabels={passwordToggleLabels}
            autoComplete="current-password"
            {...form.register("currentPassword", { required: true })}
          />
        </FormField>
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField
            label={t("account.password.new")}
            required
            error={
              form.formState.errors.newPassword
                ? t("account.validation.passwordMin")
                : undefined
            }
          >
            <Input
              type="password"
              aria-label={t("account.password.new")}
              passwordToggleLabels={passwordToggleLabels}
              autoComplete="new-password"
              {...form.register("newPassword", {
                required: true,
                minLength: 8,
              })}
            />
          </FormField>
          <FormField
            label={t("account.password.confirm")}
            required
            error={
              form.formState.errors.confirmNewPassword?.type === "validate"
                ? t("account.validation.passwordMismatch")
                : form.formState.errors.confirmNewPassword
                  ? t("account.validation.required")
                  : undefined
            }
          >
            <Input
              type="password"
              aria-label={t("account.password.confirm")}
              passwordToggleLabels={passwordToggleLabels}
              autoComplete="new-password"
              {...form.register("confirmNewPassword", {
                required: true,
                validate: (value) => value === form.getValues("newPassword"),
              })}
            />
          </FormField>
        </div>
        <FormError message={error} />
        <div className="flex justify-end">
          <Button type="submit" disabled={pending}>
            {pending
              ? t("account.password.updating")
              : t("account.password.update")}
          </Button>
        </div>
      </form>
    </Card>
  );
}

function Tab({
  active,
  icon,
  label,
  onClick,
}: {
  active: boolean;
  icon: React.ReactNode;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={active}
      onClick={onClick}
      className={`flex flex-1 items-center justify-center gap-2 rounded-lg px-3 py-2 text-sm font-medium sm:flex-none ${active ? "bg-neutral-700 text-white" : "text-neutral-400 hover:text-white"}`}
    >
      {icon}
      {label}
    </button>
  );
}
