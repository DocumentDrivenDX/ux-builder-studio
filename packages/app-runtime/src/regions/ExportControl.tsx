/* A collection's Export button and the dialog it opens (ExportDialog): the
   format and the fields to take, a line saying which rows go (the ones the
   list shows, every page), and the file is made in the browser and
   downloaded. The dialog closes and a link to the file stays under the list,
   announced, in case the browser held the download back. */
import { useEffect, useMemo, useState } from "react";
import { Button } from "@ux-builder/ui";
import { ExportDialog } from "@ux-builder/ui/patterns";
import type { Row } from "../contract";
import type { Region } from "../definition";
import { exportFields, exportFile, exportFormats, FORMAT_LABELS, mayExport, type ExportFormat } from "../export-data";
import type { Runtime, Scope } from "../runtime";

const count = (n: number) => `${n} ${n === 1 ? "row" : "rows"}`;

export function useExport(rt: Runtime, region: Region, rows: Row[], scope: Scope, opts: { title: string; narrowed: boolean }) {
  const [open, setOpen] = useState(false);
  const [ready, setReady] = useState<{ href: string; label: string } | null>(null);
  const fields = useMemo(() => exportFields(rt, region), [rt, region]);
  const formats = useMemo(() => exportFormats(region).map((f) => ({ value: f, label: FORMAT_LABELS[f] })), [region]);
  useEffect(() => () => { if (ready) URL.revokeObjectURL(ready.href); }, [ready]);
  if (!mayExport(rt, region)) return null;

  const run = ({ format, fields: keys }: { format: ExportFormat; fields: string[] }) => {
    const chosen = fields.filter((f) => keys.includes(f.key));
    const file = exportFile(rt, rows, scope, { format: format ?? formats[0].value, fields: chosen, title: opts.title });
    const href = URL.createObjectURL(new Blob([file.body], { type: file.type }));
    const a = document.createElement("a");
    a.href = href;
    a.download = file.name;
    a.rel = "noopener";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setReady({ href, label: `Download ${file.name}` });
    setOpen(false);
  };

  const label = region.export?.label ?? "Export";
  const which = `The ${count(rows.length)} the list shows${opts.narrowed ? " now, with its filters and search" : ""}, on every page, in its order.`;
  return {
    button: <Button key="export" variant="secondary" disabled={!rows.length} onClick={() => setOpen(true)}>{label}</Button>,
    dialog: (
      <ExportDialog key={fields.map((f) => f.key).join(",")} open={open} onClose={() => setOpen(false)}
        title={`${label} ${opts.title}`.trim()} description={which}
        formats={formats} fields={fields.map((f) => ({ value: f.key, label: f.label }))}
        exportLabel={`${label} ${count(rows.length)}`} onExport={run} ready={ready ?? undefined} className="app-rt-export" />
    ),
  };
}
