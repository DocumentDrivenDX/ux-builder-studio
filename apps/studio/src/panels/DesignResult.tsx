/* What the design check found on the app's screens (server/design-check.ts), in words. */
import { Notice } from "@ux-builder/ui";
import { Stack } from "@ux-builder/ui/patterns";
import type { DesignCheck, DesignFinding } from "../api";

const n = (count: number, one: string) => `${count} ${one}${count === 1 ? "" : "s"}`;
const where = (f: DesignFinding) => (f.screens.length > 3 ? `${f.screens.slice(0, 3).join(", ")} and ${f.screens.length - 3} more` : f.screens.join(", "));
// Beside the notice, not in it: a notice's body is a paragraph.
const Findings = ({ of }: { of: DesignFinding[] }) => <ul>{of.map((f, i) => <li key={i}><strong>{f.title}</strong>: {f.message} ({where(f)})</li>)}</ul>;

/** `brief`: before publishing, only what stops it and how it went. */
export function DesignResult({ check, brief = false }: { check: DesignCheck; brief?: boolean }) {
  if (check.status === "running") return <p className="studio-meta" role="status">Opening every screen to check its design…</p>;
  if (check.status !== "done") return <p className="studio-meta">{check.why} The app can still be published.</p>;
  const { screens, notOpened, findings } = check.report;
  const errors = findings.filter((f) => f.severity === "error");
  const app = findings.filter((f) => f.severity === "warning" && f.whose === "app");
  const studio = findings.length - errors.length - app.length;
  return (
    <Stack gap={3}>
      {errors.length
        ? <Notice tone="error" title={`${n(errors.length, "design error")} on its screens`} />
        : screens.length ? <Notice tone="success" title={`${n(screens.length, "screen")} opened, with no design errors`} /> : null}
      {errors.length ? <Findings of={errors} /> : null}
      {!brief && app.length ? <Notice tone="warning" title={`${n(app.length, "thing")} to improve`} /> : null}
      {!brief && app.length ? <Findings of={app} /> : null}
      {notOpened.length ? <p className="studio-meta">Not opened: {notOpened.map((x) => `${x.screen} (${x.why})`).join("; ")}.</p> : null}
      {!brief && studio ? <p className="studio-meta">{n(studio, "smaller finding")} about how the studio draws its widgets, the same in every app: nothing to change here.</p> : null}
    </Stack>
  );
}
