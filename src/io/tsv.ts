/**
 * TSV parser/serializer compatible with Excel, Google Sheets, and Apple Numbers clipboards.
 */
export function parseTsv(text: string): string[][] {
  if (text === "") return [];
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  let i = 0;

  while (i < text.length) {
    const ch = text[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (i + 1 < text.length && text[i + 1] === '"') {
          field += '"';
          i += 2;
        } else {
          inQuotes = false;
          i++;
        }
      } else {
        field += ch;
        i++;
      }
    } else if (ch === '"' && field === "") {
      inQuotes = true;
      i++;
    } else if (ch === "\t") {
      row.push(field);
      field = "";
      i++;
    } else if (ch === "\r" || ch === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
      if (ch === "\r" && i + 1 < text.length && text[i + 1] === "\n") {
        i += 2;
      } else {
        i++;
      }
    } else {
      field += ch;
      i++;
    }
  }

  if (field !== "" || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  // Strip a single trailing empty line often appended by OS clipboards
  if (
    rows.length > 1 &&
    rows[rows.length - 1]!.length === 1 &&
    rows[rows.length - 1]![0] === ""
  ) {
    rows.pop();
  }

  return rows;
}

export function serializeTsv(rows: string[][]): string {
  return rows
    .map((row) =>
      row
        .map((cell) => {
          if (
            cell.includes("\t") ||
            cell.includes("\n") ||
            cell.includes("\r") ||
            cell.includes('"')
          ) {
            return `"${cell.replace(/"/g, '""')}"`;
          }
          return cell;
        })
        .join("\t"),
    )
    .join("\n");
}
