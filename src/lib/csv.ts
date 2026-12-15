import Papa from "papaparse";

type CsvCell = string | number | boolean | null | undefined;

function safeCell(value: CsvCell) {
  if (typeof value !== "string") return value;
  if (/^[+-]\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(value)) return value;
  return /^(?:[\t\r\n]|\s*[=+\-@＝＋－＠])/.test(value) ? `'${value}` : value;
}

export function toCsv(rows: CsvCell[][], newline: "\n" | "\r\n" = "\n", quoteSemicolons = false) {
  return Papa.unparse(rows.map((row) => row.map(safeCell)), {
    newline,
    quotes: quoteSemicolons ? (value) => String(value).includes(";") : false,
  });
}
export function downloadCsv(filename: string, rows: (string | number | null | undefined)[][]) {
  const blob = new Blob(["﻿" + toCsv(rows)], { type: "text/csv;charset=utf-8" });
  downloadBlob(filename.endsWith(".csv") ? filename : `${filename}.csv`, blob);
}
export function downloadBlob(filename: string, blob: Blob, revokeAfterMs = 1000) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), revokeAfterMs);
}
