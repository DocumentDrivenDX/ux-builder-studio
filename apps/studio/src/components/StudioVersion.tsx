/* Which UX Builder Studio this is, at the foot of its menu: the version, and
   the commit it was built from (vite.config.ts puts both in at build time).
   As a rail, the version alone; the rest is its tooltip. */
declare const __STUDIO_VERSION__: { version: string; commit: string | null; date: string | null; changed: boolean };

export function StudioVersion({ compact }: { compact: boolean }) {
  const { version, commit, date, changed } = __STUDIO_VERSION__;
  const built = commit ? `Built from commit ${commit} (${date})${changed ? ", with changes since" : ""}` : "";
  return (
    <span className="studio-meta studio-nav__version" title={`UX Builder Studio ${version}${built ? `. ${built}` : ""}`}>
      {compact ? version : `Version ${version}${commit ? ` (${commit}${changed ? ", changed" : ""})` : ""}`}
    </span>
  );
}
