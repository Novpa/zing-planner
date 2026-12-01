"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { FileUp } from "lucide-react";
import {
  COLUMN_TYPE_KEYS,
  COLUMN_TYPES,
  TABLE_BATCH_MAX,
  TABLE_MAX_COLUMNS,
  TABLE_MAX_ROWS,
  type CellValues,
  type Choice,
  type ColumnDTO,
  type ColumnType,
  type TableDTO,
} from "@orbit/shared";
import { api } from "@/lib/api";
import { guessNumberFormat, guessType, newTableId, parseDelimited, valueFromText } from "@/lib/table-csv";
import { newColumnId, newRowId, tableKeys, type useTableActions } from "@/lib/tables";
import { spaceKeys } from "@/lib/spaces";
import { Modal } from "@/components/modal";
import { Button } from "@/components/ui";
import type { Directory } from "./cells";

type Target = { kind: "append"; table: TableDTO; actions: ReturnType<typeof useTableActions> } | { kind: "new"; spaceId: string; folderId?: string | null };
type Plan = { header: string; type: ColumnType; existing: ColumnDTO | null };

const MAX_FILE = 10 * 1024 * 1024;

/**
 * A CSV (or TSV) file into a table: column types are guessed from the values and can be changed before
 * importing. Into an open table, columns are matched by name and the rest are added.
 */
export function ImportDialog({ target, people, onClose }: { target: Target; people: Directory; onClose: () => void }) {
  const router = useRouter();
  const qc = useQueryClient();
  const [fileName, setFileName] = useState("");
  const [cells, setCells] = useState<string[][] | null>(null);
  const [plan, setPlan] = useState<Plan[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const body = useMemo(() => cells?.slice(1) ?? [], [cells]);

  const read = async (file: File) => {
    setError(null);
    if (file.size > MAX_FILE) return setError("That file is over 10 MB.");
    const parsed = parseDelimited(await file.text());
    if (parsed.length < 2) return setError("The file needs a header row and at least one row of data.");
    if (parsed.length - 1 > TABLE_MAX_ROWS) return setError(`Tables hold up to ${TABLE_MAX_ROWS.toLocaleString()} rows; this file has ${(parsed.length - 1).toLocaleString()}.`);
    const width = Math.min(TABLE_MAX_COLUMNS, Math.max(...parsed.map((r) => r.length)));
    const header = Array.from({ length: width }, (_, i) => parsed[0][i]?.trim() || `Column ${i + 1}`);
    const existing = target.kind === "append" ? new Map(target.table.columns.map((c) => [c.name.toLowerCase(), c])) : new Map<string, ColumnDTO>();
    setFileName(file.name);
    setCells(parsed);
    setPlan(header.map((h, i) => ({ header: h, existing: existing.get(h.toLowerCase()) ?? null, type: guessType(parsed.slice(1).map((r) => r[i] ?? "")) })));
  };

  const run = async () => {
    if (!cells) return;
    setBusy(true);
    setError(null);
    try {
      // The columns as they'll be (new ones get the guessed type, and number formats from how numbers were written).
      const columns: ColumnDTO[] = plan.map(
        (p, i) =>
          p.existing ?? {
            id: newColumnId(),
            name: p.header.slice(0, 100),
            type: p.type,
            position: (i + 1) * 1024,
            width: 180,
            options: p.type === "number" ? guessNumberFormat(body.map((r) => r[i] ?? "")) : {},
          },
      );
      const added = new Map<string, Choice[]>(columns.map((c) => [c.id, []]));
      const rows: CellValues[] = body.map((r) => {
        const values: CellValues = {};
        columns.forEach((c, i) => {
          const v = valueFromText(c, r[i] ?? "", people, added.get(c.id));
          if (v !== null) values[c.id] = v;
        });
        return values;
      });
      const withChoices = (c: ColumnDTO) => ({ ...c.options, choices: [...(c.options.choices ?? []), ...added.get(c.id)!] });

      if (target.kind === "new") {
        const id = newTableId();
        await api("/tables", {
          method: "POST",
          json: {
            id,
            spaceId: target.spaceId,
            folderId: target.folderId ?? null,
            name: fileName.replace(/\.(csv|tsv|txt)$/i, "").slice(0, 200),
            columns: columns.map((c) => ({ id: c.id, name: c.name, type: c.type, options: c.type === "select" || c.type === "multi" ? withChoices(c) : c.options })),
          },
        });
        for (let i = 0; i < rows.length; i += TABLE_BATCH_MAX) {
          await api(`/tables/${id}/rows`, {
            method: "POST",
            json: { rows: rows.slice(i, i + TABLE_BATCH_MAX).map((values, j) => ({ id: newRowId(), position: (i + j + 1) * 1024, values })) },
          });
        }
        await qc.invalidateQueries({ queryKey: spaceKeys.tree });
        router.push(`/tables/${id}`);
        onClose();
        return;
      }

      const { actions } = target;
      for (const c of columns) {
        if (!target.table.columns.some((x) => x.id === c.id)) {
          await api(`/tables/${target.table.id}/columns`, {
            method: "POST",
            json: { id: c.id, name: c.name, type: c.type, options: c.type === "select" || c.type === "multi" ? withChoices(c) : c.options },
          });
        } else if (added.get(c.id)!.length) await actions.updateColumn(c.id, { options: withChoices(c) });
      }
      await qc.invalidateQueries({ queryKey: tableKeys.table(target.table.id) });
      actions.addRows(rows.map((values) => ({ values })));
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Import failed");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title={target.kind === "new" ? "New table from a CSV file" : "Import a CSV file into this table"} onClose={onClose}>
      <div className="space-y-4 px-5 pb-5 pt-2">
        <label className="flex cursor-pointer flex-col items-center gap-2 rounded-xl border border-dashed border-border px-4 py-6 text-center text-sm text-muted hover:border-accent hover:text-foreground">
          <FileUp className="size-6" />
          {fileName ? <span className="font-medium text-foreground">{fileName}</span> : "Choose a .csv file (exported from Excel or Google Sheets)"}
          <input type="file" accept=".csv,.tsv,.txt,text/csv" className="sr-only" onChange={(e) => e.target.files?.[0] && void read(e.target.files[0])} />
        </label>

        {cells && (
          <>
            <p className="text-sm">
              <b>{body.length.toLocaleString()}</b> rows, <b>{plan.length}</b> columns.{" "}
              {target.kind === "append" ? "Columns with the same name are filled in; others are added." : "Check the column types:"}
            </p>
            <div className="max-h-64 space-y-1.5 overflow-y-auto">
              {plan.map((p, i) => (
                <div key={i} className="flex items-center gap-2 text-sm">
                  <span className="min-w-0 flex-1 truncate font-medium">{p.header}</span>
                  <span className="hidden max-w-32 truncate text-xs text-muted sm:block">{body.find((r) => r[i]?.trim())?.[i]}</span>
                  {p.existing ? (
                    <span className="w-32 text-right text-xs text-muted">into “{p.existing.name}”</span>
                  ) : (
                    <select
                      aria-label={`Type of ${p.header}`}
                      value={p.type}
                      onChange={(e) => setPlan((all) => all.map((x, j) => (j === i ? { ...x, type: e.target.value as ColumnType } : x)))}
                      className="h-8 w-32 rounded-lg border border-border bg-surface px-1.5 text-sm"
                    >
                      {COLUMN_TYPE_KEYS.filter((t) => t !== "created_by" && t !== "last_edited" && t !== "files").map((t) => (
                        <option key={t} value={t}>
                          {COLUMN_TYPES[t].label}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              ))}
            </div>
          </>
        )}
        {error && <p className="text-sm text-danger">{error}</p>}
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={run} disabled={!cells || busy}>
            {busy ? "Importing…" : `Import ${body.length ? body.length.toLocaleString() + " rows" : ""}`}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
