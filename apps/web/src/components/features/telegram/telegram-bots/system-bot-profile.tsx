import { ConfiguredSystemBotProfileModal } from "./configured-system-bot-profile-modal";
import type { useSystemBot } from "./use-system-bot";

export function SystemBotProfile({ system }: { system: ReturnType<typeof useSystemBot> }) {
  const { systemBot, updateProfile, editingEnvironment, setEditingEnvironment } = system;
  if (!editingEnvironment) return null;
  return (
    <ConfiguredSystemBotProfileModal
      key={editingEnvironment}
      open
      applicationType="NONE"
      runtimes={systemBot?.runtimes ?? []}
      environment={editingEnvironment}
      saving={updateProfile.isPending}
      onClose={() => setEditingEnvironment(null)}
      onEnvironmentChange={(environment) => setEditingEnvironment(environment)}
      onSubmit={(input) =>
        updateProfile.mutate({ environment: editingEnvironment, ...input })
      }
    />
  );
}
