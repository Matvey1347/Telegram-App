export function hasPostContent(
  post?: { text?: string; imageUrls?: string[]; mediaItems?: unknown[] } | null,
) {
  return Boolean(
    post?.text?.trim() || post?.imageUrls?.length || post?.mediaItems?.length,
  );
}
