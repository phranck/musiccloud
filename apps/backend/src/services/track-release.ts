/** Compare release labels only after the recording has been identified. */
function releaseName(value?: string | null): string {
  return (value ?? "")
    .normalize("NFKD")
    .toLowerCase()
    .replace(/\p{Mark}/gu, "")
    .replace(/[^\p{Letter}\p{Number}]/gu, "");
}

/** Allow a single spelling edit in longer names, but keep numbered editions distinct. */
function spellingVariant(left: string, right: string): boolean {
  if (Math.min(left.length, right.length) < 5 || Math.abs(left.length - right.length) > 1) return false;
  let i = 0;
  while (i < left.length && left[i] === right[i]) i++;
  if (/\d/.test((left[i] ?? "") + (right[i] ?? ""))) return false;
  if (left.length !== right.length) {
    return left.length > right.length ? left.slice(i + 1) === right.slice(i) : right.slice(i + 1) === left.slice(i);
  }
  if (left.slice(i + 1) === right.slice(i + 1)) return true;
  return left[i] === right[i + 1] && right[i] === left[i + 1] && left.slice(i + 2) === right.slice(i + 2);
}

/** Only contradict an observed provider match when both release names are known. */
export function releaseConflict(a?: string | null, b?: string | null): boolean {
  const left = releaseName(a);
  const right = releaseName(b);
  return !!left && !!right && left !== right && !spellingVariant(left, right);
}

/** A known release requires a named match here. Exact source URLs are checked separately. */
export function selectRelease<T extends { album_name: string | null }>(rows: T[], albumName?: string): T | undefined {
  const wanted = releaseName(albumName);
  if (!wanted) return rows[0];
  return (
    rows.find((row) => releaseName(row.album_name) === wanted) ??
    rows.find((row) => releaseName(row.album_name) && !releaseConflict(row.album_name, albumName))
  );
}
