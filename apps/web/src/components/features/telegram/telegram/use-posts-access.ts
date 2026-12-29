import { useAuth } from "@/hooks/use-auth";
import { workspaceCan } from "@/lib/features/workspace/workspace-can";

/** What the reader may do with posts, as the API routes check it. Nothing while the access loads. */
export function usePostsAccess() {
  const access = useAuth().workspace?.access;
  const create = workspaceCan(access, "posts.create");
  const edit = workspaceCan(access, "posts.editAny");
  return {
    loaded: Boolean(access),
    create,
    edit,
    remove: workspaceCan(access, "posts.deleteAny"),
    schedule: workspaceCan(access, "posts.schedule"),
    publish: workspaceCan(access, "posts.publish"),
    /** AI Posting is settings and generation only: there is nothing in it to read. */
    aiPosting: create || edit,
  };
}
