import type { AxiosInstance, AxiosRequestConfig } from "axios";
import type { AccountShell, AppAppearanceKey, EditorShortcutPreferences } from "@telegram-system/shared";
import type {
  AccountMe,
  AuthResponse,
  GlobalSearchResult,
  Icon,
  MeResponse,
  Transaction,
  WorkspaceInfo,
  WorkspaceInvestorSummary,
  WorkspaceMember,
  WorkspaceMemberSelectOption,
  MemberFinanceDetails,
  MemberFinanceSummary,
} from "../../api-types";

type FeedbackConfigFactory = (
  config: AxiosRequestConfig & {
    feedback?: { mode?: "automatic" | "managed" | "silent" };
  },
) => AxiosRequestConfig;
type CrudFactory = <T>(path: string) => {
  list: () => Promise<T[]>;
  get: (id: string) => Promise<T>;
  create: (payload: Record<string, unknown>) => Promise<T>;
  update: (id: string, payload: Record<string, unknown>) => Promise<T>;
  remove: (id: string) => Promise<T>;
};

export function createWorkspaceApi({
  api,
  crud,
  silentFeedbackConfig,
  withFeedback,
}: {
  api: AxiosInstance;
  crud: CrudFactory;
  silentFeedbackConfig: AxiosRequestConfig;
  withFeedback: FeedbackConfigFactory;
}) {
  const authApi = {
    login: async (email: string, password: string) =>
      (await api.post<AuthResponse>("/auth/login", { email, password })).data,
    register: async (payload: {
      email: string;
      password: string;
      name: string;
      workspaceName?: string;
      locale?: "en" | "ru";
    }) => (await api.post<AuthResponse>("/auth/register", payload)).data,
    forgotPassword: async (email: string) =>
      (await api.post<{ message: string }>("/auth/forgot-password", { email }))
        .data,
    resetPassword: async (token: string, password: string) =>
      (
        await api.post<{ message: string }>("/auth/reset-password", {
          token,
          password,
        })
      ).data,
    me: async () => (await api.get<MeResponse>("/auth/me")).data,
  };

  const accountApi = {
    shell: async () => (await api.get<AccountShell>("/account/shell")).data,
    me: async () => (await api.get<AccountMe>("/account/me")).data,
    updateMe: async (payload: {
      name?: string;
      email?: string;
      avatarIconId?: string | null;
      telegramUsername?: string | null;
      telegramUserAccountIds?: string[];
      editorShortcuts?: EditorShortcutPreferences;
      locale?: "en" | "ru";
    }) => (await api.patch<AccountMe>("/account/me", payload)).data,
    updateLocale: async (locale: "en" | "ru") =>
      (
        await api.patch<{ locale: "en" | "ru" }>(
          "/account/locale",
          { locale },
          silentFeedbackConfig,
        )
      ).data,
    updateAppearance: async (appearance: AppAppearanceKey) =>
      (
        await api.patch<{ appearance: AppAppearanceKey }>(
          "/account/appearance",
          { appearance },
          silentFeedbackConfig,
        )
      ).data,
    updatePassword: async (payload: {
      currentPassword: string;
      newPassword: string;
    }) =>
      (await api.patch<{ success: boolean }>("/account/password", payload))
        .data,
    updateWorkspace: async (payload: {
      name: string;
      timezone?: string;
      avatarIconId?: string | null;
    }) => (await api.patch<AccountMe>("/account/workspace", payload)).data,
  };

  const workspacesApi = {
    list: async () => (await api.get<WorkspaceInfo[]>("/workspaces")).data,
    selected: async () =>
      (await api.get<WorkspaceInfo>("/workspaces/selected")).data,
    create: async (payload: { name: string; avatarIconId?: string | null }) =>
      (await api.post<WorkspaceInfo>("/workspaces", payload)).data,
    update: async (
      id: string,
      payload: {
        name?: string;
        timezone?: string;
        avatarIconId?: string | null;
      },
    ) => (await api.patch<WorkspaceInfo>(`/workspaces/${id}`, payload)).data,
    remove: async (id: string) =>
      (await api.delete<{ success: boolean }>(`/workspaces/${id}`)).data,
  };

  const globalSearchApi = {
    search: async (query: string) =>
      (
        await api.get<GlobalSearchResult[]>("/global-search", {
          params: { q: query },
        })
      ).data,
  };

  const iconsApi = {
    list: async (search?: string) =>
      (
        await api.get<Icon[]>("/icons", {
          params: search ? { search } : undefined,
        })
      ).data,
    get: async (id: string) => (await api.get<Icon>(`/icons/${id}`)).data,
    upload: async (file: File): Promise<{ imageUrl: string }> => {
      const formData = new FormData();
      formData.append("file", file);
      return (
        await api.post<{ imageUrl: string }>(
          "/icons/upload",
          formData,
          withFeedback({
            headers: { "Content-Type": "multipart/form-data" },
            feedback: { mode: "managed" },
          }),
        )
      ).data;
    },
    createCustom: async (payload: { name: string; imageUrl: string }) =>
      (await api.post<Icon>("/icons/custom", payload, silentFeedbackConfig))
        .data,
    createTemporaryImage: async (payload: {
      imageUrl: string;
      fileName?: string;
    }) =>
      (
        await api.post<Icon>(
          "/icons/temporary-image",
          payload,
          silentFeedbackConfig,
        )
      ).data,
    createEmoji: async (payload: { name: string; emoji: string }) =>
      (await api.post<Icon>("/icons/emoji", payload, silentFeedbackConfig))
        .data,
    remove: async (id: string) =>
      (
        await api.delete<{ success: boolean }>(
          `/icons/${id}`,
          silentFeedbackConfig,
        )
      ).data,
  };

  const workspaceMembersApi = {
    ...crud<WorkspaceMember>("/workspace-members"),
    select: async () =>
      (
        await api.get<WorkspaceMemberSelectOption[]>(
          "/workspace-members/select",
        )
      ).data,
    investments: async (memberId: string, displayCurrency?: string) =>
      (
        await api.get<Transaction[]>(
          `/workspace-members/${memberId}/investments`,
          { params: { displayCurrency } },
        )
      ).data,
    investmentsSummary: async () =>
      (await api.get<WorkspaceInvestorSummary[]>("/workspace-members/investments/summary")).data,
  };

  const memberFinanceApi = {
    summaries: async (displayCurrency?: string) =>
      (await api.get<MemberFinanceSummary[]>("/member-finance/summaries", { params: { displayCurrency } })).data,
    details: async (memberId: string, displayCurrency?: string) =>
      (await api.get<MemberFinanceDetails>(`/member-finance/${memberId}`, { params: { displayCurrency } })).data,
    pay: async (
      memberId: string,
      payload: {
        amount: number;
        accountId: string;
        date?: string;
        notes?: string;
      },
    ) => (await api.post(`/member-finance/${memberId}/pay`, payload)).data,
    investSalary: async (
      memberId: string,
      payload: { amount: number; date?: string; notes?: string },
    ) =>
      (await api.post(`/member-finance/${memberId}/invest-salary`, payload))
        .data,
  };

  return {
    accountApi,
    authApi,
    globalSearchApi,
    iconsApi,
    workspaceMembersApi,
    memberFinanceApi,
    workspacesApi,
  };
}
