import {
  TRANSFER_FIELDS,
  flatSettings,
} from "./ai-posting-settings-transfer.mjs";

/**
 * Task 190: reads one channel's AI-posting settings from the LOCAL API and writes the file `diff` compares
 * against prod. Only TRANSFER_FIELDS leave the local copy: no posts, drafts, tokens, sessions or integrations.
 * io: { api(method, path, {workspace}), writeJson(path, value), now() }
 */
export async function exportLocal(options, io) {
  const { workspaceId, channelId, file } = options;
  if (!workspaceId || !channelId || !file)
    throw new Error("Нужны --workspace-id, --channel и --file (локальные).");
  const settings = await io.api(
    "GET",
    `/telegram-channels/${channelId}/ai-posting`,
    {
      workspace: workspaceId,
    },
  );
  const source = flatSettings(settings);
  const configuration = Object.fromEntries(
    TRANSFER_FIELDS.filter((key) => Object.hasOwn(source, key)).map((key) => [
      key,
      source[key],
    ]),
  );
  // Only the on/off flag: the autopilot response also carries run history and costs, which never leave.
  const autopilot = await io.api(
    "GET",
    `/telegram-channels/${channelId}/ai-posting/autopilot`,
    { workspace: workspaceId },
  );
  io.writeJson(file, {
    kind: "ai-posting-settings-export",
    exportedAt: io.now().toISOString(),
    sourceChannelTitle: settings?.channel?.title ?? null,
    sourceVersion: settings?.configurationVersion ?? null,
    autopilot: { enabled: autopilot?.enabled === true },
    configuration,
  });
  return { fields: Object.keys(configuration) };
}

/** Local API only: http://localhost, bearer from LOCAL_API_TOKEN (never from argv). */
export function localApi(env = process.env) {
  const base = env.LOCAL_API_URL ?? "http://localhost:4310/api";
  if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//u.test(`${base}/`))
    throw new Error("LOCAL_API_URL должен быть localhost.");
  if (!env.LOCAL_API_TOKEN)
    throw new Error("Нужен LOCAL_API_TOKEN (локальный).");
  return async (method, path, { workspace } = {}) => {
    const response = await fetch(`${base}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${env.LOCAL_API_TOKEN}`,
        "x-workspace-id": workspace,
      },
    });
    if (!response.ok)
      throw new Error(`${method} ${path}: HTTP ${response.status}`);
    return response.json();
  };
}
