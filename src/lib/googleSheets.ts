/**
 * Lightweight Google Sheets API v4 client helper.
 * Uses strictly in-memory OAuth access tokens (never stored in localStorage/sessionStorage).
 */

export interface SheetTabMeta {
  title: string;
  sheetId: number;
  rowCount: number;
  columnCount: number;
}

export interface SpreadsheetMeta {
  spreadsheetId: string;
  title: string;
  tabs: SheetTabMeta[];
}

export type SheetTabRole = 'ignore' | 'steel' | 'rolling';

export interface SavedSheetsLinkConfig {
  spreadsheetUrl: string;
  spreadsheetId: string;
  title: string;
  tabRoles: Record<string, SheetTabRole>;
  lastSyncedAt?: string;
}

const SHEETS_CONFIG_STORAGE_KEY = 'captain_sheets_link_config';

export class SheetsApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'SheetsApiError';
    this.status = status;
  }
}

export function extractSpreadsheetId(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  const urlMatch = trimmed.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
  if (urlMatch?.[1]) return urlMatch[1];
  if (/^[a-zA-Z0-9-_]{20,}$/.test(trimmed)) return trimmed;
  return null;
}

export function inferTabRole(tabTitle: string): SheetTabRole {
  const lower = tabTitle.toLowerCase();
  if (
    lower.includes('furnace') ||
    lower.includes('steel') ||
    lower.includes('heat') ||
    lower.includes('appdata') ||
    lower.includes('ফার্নেস') ||
    lower.includes('স্টিল')
  ) {
    return 'steel';
  }
  if (
    lower.includes('rolling') ||
    lower.includes('8mm') ||
    lower.includes('10mm') ||
    lower.includes('12mm') ||
    lower.includes('16mm') ||
    lower.includes('20mm') ||
    lower.includes('22mm') ||
    lower.includes('25mm') ||
    lower.includes('production final') ||
    lower.includes('রোলিং')
  ) {
    return 'rolling';
  }
  return 'ignore';
}

export function loadSavedSheetsConfig(): SavedSheetsLinkConfig | null {
  try {
    const raw = window.localStorage.getItem(SHEETS_CONFIG_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SavedSheetsLinkConfig;
    if (!parsed?.spreadsheetId) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function saveSheetsConfig(config: SavedSheetsLinkConfig): void {
  try {
    window.localStorage.setItem(SHEETS_CONFIG_STORAGE_KEY, JSON.stringify(config));
  } catch {
    // ignore storage errors
  }
}

function escapeSheetTitle(title: string): string {
  return `'${title.replace(/'/g, "''")}'`;
}

async function parseGoogleError(res: Response): Promise<string> {
  try {
    const data = await res.json();
    if (data?.error?.message) return String(data.error.message);
  } catch {
    // ignore parse failure
  }
  if (res.status === 401) {
    return 'Your Google Sheets session has expired. Please reconnect.';
  }
  if (res.status === 403) {
    return 'Access denied. Make sure your signed-in Google account has view access to this spreadsheet.';
  }
  if (res.status === 404) {
    return 'Spreadsheet not found. Please check the Google Sheets link or ID.';
  }
  return `Google Sheets request failed (HTTP ${res.status}).`;
}

export async function fetchSpreadsheetMeta(
  spreadsheetId: string,
  accessToken: string,
): Promise<SpreadsheetMeta> {
  const url =
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}` +
    `?fields=properties.title,sheets.properties(sheetId,title,gridProperties(rowCount,columnCount))`;

  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });

  if (!res.ok) {
    throw new SheetsApiError(await parseGoogleError(res), res.status);
  }

  const data = (await res.json()) as {
    properties?: { title?: string };
    sheets?: Array<{
      properties?: {
        sheetId?: number;
        title?: string;
        gridProperties?: { rowCount?: number; columnCount?: number };
      };
    }>;
  };

  const tabs: SheetTabMeta[] = (data.sheets ?? [])
    .map((s) => ({
      sheetId: s.properties?.sheetId ?? 0,
      title: s.properties?.title ?? '',
      rowCount: s.properties?.gridProperties?.rowCount ?? 0,
      columnCount: s.properties?.gridProperties?.columnCount ?? 0,
    }))
    .filter((t) => t.title.length > 0);

  return {
    spreadsheetId,
    title: data.properties?.title ?? spreadsheetId,
    tabs,
  };
}

export async function fetchSheetValues(
  spreadsheetId: string,
  tabTitle: string,
  accessToken: string,
): Promise<string[][]> {
  const range = escapeSheetTitle(tabTitle);
  const url =
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}` +
    `/values/${encodeURIComponent(range)}?valueRenderOption=FORMATTED_VALUE`;

  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });

  if (!res.ok) {
    throw new SheetsApiError(await parseGoogleError(res), res.status);
  }

  const data = (await res.json()) as { values?: unknown[][] };
  const rows = data.values ?? [];
  return rows.map((row) =>
    Array.isArray(row) ? row.map((cell) => (cell === null || cell === undefined ? '' : String(cell).trim())) : [],
  );
}

/**
 * Fetches a compact top slice (default A1:Z40) across many tabs in one batchGet request
 * so the app can inspect actual content and auto-classify every tab in a workbook.
 */
export async function fetchTabsSampleValues(
  spreadsheetId: string,
  tabTitles: string[],
  accessToken: string,
  sampleRange = 'A1:Z40',
): Promise<Record<string, string[][]>> {
  const result: Record<string, string[][]> = {};
  if (tabTitles.length === 0) return result;

  // Chunk ranges to keep query string length safe even for workbooks with 50+ tabs
  const CHUNK_SIZE = 20;
  for (let i = 0; i < tabTitles.length; i += CHUNK_SIZE) {
    const chunk = tabTitles.slice(i, i + CHUNK_SIZE);
    const params = new URLSearchParams({ valueRenderOption: 'FORMATTED_VALUE' });
    for (const title of chunk) {
      params.append('ranges', `${escapeSheetTitle(title)}!${sampleRange}`);
    }

    const url =
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}` +
      `/values:batchGet?${params.toString()}`;

    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });

    if (!res.ok) {
      throw new SheetsApiError(await parseGoogleError(res), res.status);
    }

    const data = (await res.json()) as {
      valueRanges?: Array<{ range?: string; values?: unknown[][] }>;
    };

    const valueRanges = data.valueRanges ?? [];
    for (let j = 0; j < chunk.length; j++) {
      const rawRows = valueRanges[j]?.values ?? [];
      result[chunk[j]] = rawRows.map((row) =>
        Array.isArray(row)
          ? row.map((cell) => (cell === null || cell === undefined ? '' : String(cell).trim()))
          : [],
      );
    }
  }

  return result;
}
