// The StoragePug walkthrough is under NDA: it only shows for links carrying ?key=<STORAGEPUG_KEY>.
// The key lives in a Worker secret, never in this (public) repo.
export function hasStoragepugAccess(key: unknown): key is string {
  const secret = process.env.STORAGEPUG_KEY;
  return Boolean(secret) && typeof key === "string" && key === secret;
}
