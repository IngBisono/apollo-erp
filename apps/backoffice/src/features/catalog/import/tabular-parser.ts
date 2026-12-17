export const MAX_IMPORT_BYTES = 1024 * 1024;
export const MAX_IMPORT_ROWS = 1000;

export type TabularDelimiter = "\t" | "," | ";";

export type ParsedTabularRow = {
  lineNumber: number;
  cells: string[];
};

export type ParsedTabularSheet =
  | {
      ok: true;
      delimiter: TabularDelimiter | null;
      headers: string[];
      rows: ParsedTabularRow[];
    }
  | {
      ok: false;
      errorCode: "too_large" | "empty" | "too_many_rows" | "unclosed_quote";
    };

/**
 * Decodes uploaded `.csv` / tabular bytes supporting UTF-8 BOM, strict UTF-8,
 * and Windows-1252 fallback (commonly exported by Excel in Spanish locales).
 * Rejects UTF-16 BOM explicitly so Excel `.txt` exports are never garbled.
 */
export function decodeTabularBytes(bytes: Uint8Array): {
  text: string;
  encoding: "utf-8" | "windows-1252";
  utf16Unsupported?: boolean;
} {
  if (
    bytes.length >= 2 &&
    ((bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff))
  ) {
    return { text: "", encoding: "utf-8", utf16Unsupported: true };
  }

  const withoutBom =
    bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf
      ? bytes.subarray(3)
      : bytes;

  try {
    const utf8 = new TextDecoder("utf-8", { fatal: true }).decode(withoutBom);
    return { text: utf8.replace(/^\uFEFF/, ""), encoding: "utf-8" };
  } catch {
    const win1252 = new TextDecoder("windows-1252").decode(withoutBom);
    return { text: win1252.replace(/^\uFEFF/, ""), encoding: "windows-1252" };
  }
}

/**
 * Detects column delimiter solely from the header line (first non-empty row).
 * Returns `null` when no delimiter appears on the header line so single-column
 * sheets preserve commas inside cell values (e.g. "Hotel Sol, S.A.").
 */
export function detectTabularDelimiter(text: string): TabularDelimiter | null {
  let inQuotes = false;
  let atCellStart = true;
  let seenHeaderContent = false;
  let tabCount = 0;
  let commaCount = 0;
  let semicolonCount = 0;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          i += 1;
        } else {
          inQuotes = false;
        }
      }
      continue;
    }

    if (ch === '"' && atCellStart) {
      inQuotes = true;
      atCellStart = false;
      seenHeaderContent = true;
      continue;
    }

    if (ch === "\n" || ch === "\r") {
      if (seenHeaderContent) break;
      atCellStart = true;
      continue;
    }

    if (ch === "\t" || ch === "," || ch === ";") {
      if (ch === "\t") tabCount += 1;
      else if (ch === ",") commaCount += 1;
      else semicolonCount += 1;
      atCellStart = true;
      seenHeaderContent = true;
      continue;
    }

    if (ch.trim().length > 0) {
      seenHeaderContent = true;
    }
    atCellStart = false;
  }

  if (tabCount > 0) return "\t";
  if (semicolonCount > commaCount) return ";";
  if (commaCount > 0) return ",";
  return null;
}

export function parseTabularText(rawText: string): ParsedTabularSheet {
  const text = rawText.replace(/^\uFEFF/, "");
  const byteSize = new TextEncoder().encode(text).byteLength;
  if (byteSize > MAX_IMPORT_BYTES) {
    return { ok: false, errorCode: "too_large" };
  }

  if (!text.trim()) {
    return { ok: false, errorCode: "empty" };
  }

  const delimiter = detectTabularDelimiter(text);
  const parsedRows: ParsedTabularRow[] = [];

  let currentRow: string[] = [];
  let currentCell = "";
  let inQuotes = false;
  let atCellStart = true;
  let lineNumber = 1;
  let rowStartLine = 1;

  function flushRow() {
    currentRow.push(currentCell);
    const hasContent = currentRow.some((cell) => cell.trim().length > 0);
    if (hasContent) {
      parsedRows.push({ lineNumber: rowStartLine, cells: currentRow });
    }
    currentRow = [];
    currentCell = "";
    atCellStart = true;
  }

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];

    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          currentCell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        if (ch === "\r" && text[i + 1] === "\n") {
          currentCell += "\n";
          i += 1;
          lineNumber += 1;
        } else if (ch === "\n" || ch === "\r") {
          currentCell += "\n";
          lineNumber += 1;
        } else {
          currentCell += ch;
        }
      }
      continue;
    }

    // Only a quote at the very start of a cell opens a quoted value;
    // mid-cell quotes (e.g. Salón 5" norte) stay literal characters.
    if (ch === '"' && atCellStart) {
      inQuotes = true;
      atCellStart = false;
      continue;
    }
    if (delimiter !== null && ch === delimiter) {
      currentRow.push(currentCell);
      currentCell = "";
      atCellStart = true;
      continue;
    }
    if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && text[i + 1] === "\n") {
        i += 1;
      }
      flushRow();
      lineNumber += 1;
      rowStartLine = lineNumber;
      continue;
    }
    currentCell += ch;
    atCellStart = false;
  }

  if (inQuotes) {
    return { ok: false, errorCode: "unclosed_quote" };
  }

  if (currentCell.length > 0 || currentRow.length > 0) {
    flushRow();
  }

  if (parsedRows.length === 0) {
    return { ok: false, errorCode: "empty" };
  }

  const [headerRow, ...dataRows] = parsedRows;
  if (dataRows.length === 0) {
    return { ok: false, errorCode: "empty" };
  }
  if (dataRows.length > MAX_IMPORT_ROWS) {
    return { ok: false, errorCode: "too_many_rows" };
  }

  return {
    ok: true,
    delimiter,
    headers: headerRow.cells.map((cell) => cell.trim()),
    rows: dataRows,
  };
}

function formatTsvCell(value: string): string {
  const cleaned = value.replace(/\r\n|\r|\n/g, " ");
  if (cleaned.includes("\t") || cleaned.includes('"')) {
    return `"${cleaned.replace(/"/g, '""')}"`;
  }
  return cleaned;
}

export function buildPendingRowsTsv(
  headers: readonly string[],
  pendingRows: ReadonlyArray<{ rawCells: readonly string[]; reason: string }>,
  reasonHeader: string,
): string {
  const headerLine = [...headers, reasonHeader].map(formatTsvCell).join("\t");
  const dataLines = pendingRows.map((row) => {
    const padded = headers.map((_, index) => row.rawCells[index] ?? "");
    return [...padded, row.reason].map(formatTsvCell).join("\t");
  });
  return [headerLine, ...dataLines].join("\n");
}
