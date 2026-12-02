import crypto from 'node:crypto';
import JSZip from 'jszip';
import { XMLParser } from 'fast-xml-parser';
import {
  mapXtbCategory,
  mapXtbTicker,
  type MappedInstrumentMeta,
} from '@/lib/market/symbol-map';
import type { TaxWrapper, TransactionType } from '@/lib/engine/types';

export interface ParsedXtbTransaction {
  externalId: string;
  positionId: string | null;
  executedAt: string; // ISO UTC
  type: TransactionType;
  brokerTicker: string | null;
  instrumentName: string | null;
  rawCategory: string | null;
  product: string | null;
  quantity: number | null;
  unitPrice: number | null;
  amount: number;
  currency: string;
  fxRate: number | null;
  counterpartyAccountExt: string | null;
  comment: string | null;
  rawPayload: Record<string, string>;
}

export interface ParsedOpenPosition {
  brokerTicker: string;
  instrumentName: string;
  rawCategory: string | null;
  volume: number;
  currentPrice: number | null;
  marketValue: number | null;
}

export interface WorkbookReconciliation {
  expectedCashBalance: number | null;
  computedCashBalance: number;
  cashDiff: number | null;
  openPositionsChecked: number;
  qtyMismatches: {
    ticker: string;
    ledgerQty: number;
    openPosQty: number;
    diff: number;
  }[];
  unmatchedRows: { rowNumber: number; type: string; comment: string }[];
  spinoffsSynthesized: number;
  isBalanced: boolean;
}

export interface ParsedXtbWorkbook {
  fileName: string;
  externalAccountId: string;
  accountName: string;
  currency: string;
  taxWrapper: TaxWrapper;
  transactions: ParsedXtbTransaction[];
  instruments: (MappedInstrumentMeta & { name: string })[];
  openPositions: ParsedOpenPosition[];
  reconciliation: WorkbookReconciliation;
}

export interface ParsedXtbUpload {
  fileSha256: string;
  workbooks: ParsedXtbWorkbook[];
}

const xmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  removeNSPrefix: true,
  parseTagValue: false,
  trimValues: false,
});

function asArray<T>(val: T | T[] | undefined | null): T[] {
  if (val === undefined || val === null) return [];
  return Array.isArray(val) ? val : [val];
}

function extractXmlText(node: unknown): string {
  if (node === undefined || node === null) return '';
  if (typeof node === 'string' || typeof node === 'number' || typeof node === 'boolean') {
    return String(node);
  }
  if (Array.isArray(node)) {
    return node.map(extractXmlText).join('');
  }
  if (typeof node === 'object') {
    const rec = node as Record<string, unknown>;
    if (rec['#text'] !== undefined) return String(rec['#text']);
    if (rec.t !== undefined) return extractXmlText(rec.t);
    if (rec.r !== undefined) return extractXmlText(rec.r);
  }
  return '';
}

function parseNumber(raw: string | undefined | null): number | null {
  if (!raw) return null;
  const cleaned = raw.trim().replace(/\s+/g, '').replace(',', '.');
  if (cleaned === '') return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

export function excelSerialToIso(raw: string | undefined | null): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const num = Number(trimmed);
  if (Number.isFinite(num) && num > 20000 && num < 80000) {
    const utcMs = Date.UTC(1899, 11, 30) + Math.round(num * 86_400_000);
    return new Date(utcMs).toISOString();
  }

  // DD.MM.YYYY HH:mm(:ss)
  const plMatch = trimmed.match(
    /^(\d{2})\.(\d{2})\.(\d{4})(?:[\sT](\d{2}):(\d{2})(?::(\d{2}))?)?$/
  );
  if (plMatch) {
    const [, dd, mm, yyyy, hh = '00', min = '00', ss = '00'] = plMatch;
    return new Date(`${yyyy}-${mm}-${dd}T${hh}:${min}:${ss}Z`).toISOString();
  }

  // YYYY-MM-DD HH:mm(:ss)
  const isoMatch = trimmed.match(
    /^(\d{4})-(\d{2})-(\d{2})(?:[\sT](\d{2}):(\d{2})(?::(\d{2}))?)?Z?$/
  );
  if (isoMatch) {
    const [, yyyy, mm, dd, hh = '00', min = '00', ss = '00'] = isoMatch;
    return new Date(`${yyyy}-${mm}-${dd}T${hh}:${min}:${ss}Z`).toISOString();
  }

  const parsed = new Date(trimmed);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

export function parseXtbTradeComment(comment: string): {
  quantity: number;
  unitPrice: number;
} | null {
  const m = comment
    .trim()
    .match(
      /^(?:OPEN|CLOSE)\s+(?:BUY|SELL)\s+(?:[A-Z0-9._-]+\s+)?([0-9]+(?:[.,][0-9]+)?)(?:\/[0-9]+(?:[.,][0-9]+)?)?\s+@\s+([0-9]+(?:[.,][0-9]+)?)/i
    );
  if (!m) return null;
  const quantity = parseNumber(m[1]);
  const unitPrice = parseNumber(m[2]);
  if (quantity === null || unitPrice === null) return null;
  return { quantity, unitPrice };
}

export function parseXtbTransferComment(
  comment: string,
  ownAccountExt: string
): { counterpartyAccountExt: string | null; fxRate: number | null } {
  const conv = comment.match(
    /from TA:\s*(\d+)\s+to:\s*(\d+),\s*Exchange rate:\s*([0-9]+(?:[.,][0-9]+)?)/i
  );
  if (conv) {
    const fromTa = conv[1];
    const toTa = conv[2];
    const fxRate = parseNumber(conv[3]);
    const counterpartyAccountExt =
      fromTa === ownAccountExt ? toTa : toTa === ownAccountExt ? fromTa : toTa;
    return { counterpartyAccountExt, fxRate };
  }
  return { counterpartyAccountExt: null, fxRate: null };
}

function mapOperationType(rawType: string): TransactionType | null {
  const norm = rawType.trim().toLowerCase();
  if (norm === 'stock purchase' || norm === 'zakup akcji') return 'buy';
  if (norm === 'stock sell' || norm === 'sprzedaż akcji') return 'sell';
  if (norm === 'dividend') return 'dividend';
  if (norm === 'dividend from foreign company on pl market') return 'dividend_foreign_pl';
  if (norm === 'withholding tax') return 'withholding_tax';
  if (norm === 'deposit' || norm === 'wpłata') return 'deposit';
  if (norm === 'withdrawal' || norm === 'wypłata') return 'withdrawal';
  if (norm === 'ike deposit') return 'ike_deposit';
  if (norm === 'transfer') return 'transfer';
  if (norm === 'free funds interest') return 'free_funds_interest';
  if (norm === 'free funds interest tax') return 'free_funds_interest_tax';
  if (norm === 'close trade') return 'cfd_close';
  if (norm === 'swap') return 'cfd_swap';
  if (norm === 'sec fee' || norm === 'fee' || norm === 'commission') return 'fee';
  if (norm === 'correction') return 'correction';
  return null;
}

type SheetRows = { rowNumber: number; cells: Record<string, string> }[];

async function readXlsxSheets(buffer: Buffer): Promise<Map<string, SheetRows>> {
  const zip = await JSZip.loadAsync(buffer);
  const sst: string[] = [];

  const sstFile = zip.file('xl/sharedStrings.xml');
  if (sstFile) {
    const xml = await sstFile.async('string');
    const doc = xmlParser.parse(xml);
    for (const si of asArray(doc?.sst?.si)) {
      sst.push(extractXmlText(si));
    }
  }

  const wbXml = await zip.file('xl/workbook.xml')?.async('string');
  const relsXml = await zip.file('xl/_rels/workbook.xml.rels')?.async('string');
  if (!wbXml || !relsXml) {
    throw new Error('Nieprawidłowy plik XLSX: brak struktury workbook.xml');
  }

  const wbDoc = xmlParser.parse(wbXml);
  const relsDoc = xmlParser.parse(relsXml);

  const relMap = new Map<string, string>();
  for (const rel of asArray(relsDoc?.Relationships?.Relationship)) {
    const r = rel as Record<string, string>;
    if (r['@_Id'] && r['@_Target']) {
      let target = r['@_Target'].replace(/^\/+/, '');
      if (!target.startsWith('xl/')) target = `xl/${target}`;
      relMap.set(r['@_Id'], target);
    }
  }

  const sheets = new Map<string, SheetRows>();
  for (const sh of asArray(wbDoc?.workbook?.sheets?.sheet)) {
    const s = sh as Record<string, string>;
    const name = s['@_name'];
    const rId = s['@_id'];
    const target = rId ? relMap.get(rId) : undefined;
    if (!name || !target) continue;

    const sheetFile = zip.file(target);
    if (!sheetFile) continue;

    const sXml = await sheetFile.async('string');
    const sDoc = xmlParser.parse(sXml);
    const parsedRows: SheetRows = [];

    for (const row of asArray(sDoc?.worksheet?.sheetData?.row)) {
      const rowObj = row as Record<string, unknown>;
      const rowNumber = Number(rowObj['@_r'] ?? 0);
      const cells: Record<string, string> = {};

      for (const cell of asArray(rowObj.c)) {
        const c = cell as Record<string, unknown>;
        const ref = String(c['@_r'] ?? '');
        const col = ref.replace(/\d+$/, '');
        if (!col) continue;
        const type = String(c['@_t'] ?? '');
        let value = '';
        if (type === 's' && c.v !== undefined) {
          value = sst[Number(extractXmlText(c.v))] ?? '';
        } else if (type === 'inlineStr' && c.is !== undefined) {
          value = extractXmlText(c.is);
        } else if (c.v !== undefined) {
          value = extractXmlText(c.v);
        }
        cells[col] = value;
      }

      if (Object.values(cells).some((v) => v !== '')) {
        parsedRows.push({ rowNumber, cells });
      }
    }

    sheets.set(name, parsedRows);
  }

  return sheets;
}

function buildColIndex(headerCells: Record<string, string>): Map<string, string> {
  const map = new Map<string, string>();
  for (const [col, label] of Object.entries(headerCells)) {
    const norm = label.trim().toLowerCase();
    if (norm) map.set(norm, col);
  }
  return map;
}

function inferAccountDefaults(
  fileName: string,
  cashRows: SheetRows,
  openRows: SheetRows
): {
  externalAccountId: string;
  currency: string;
  taxWrapper: TaxWrapper;
  accountName: string;
} {
  const baseName = fileName.split('/').pop() ?? fileName;
  const fnMatch = baseName.match(/^(USD|PLN|EUR|GBP|IKE|IKZE)_(\d+)_/i);

  // Use Cash Operations B1 first because Open Positions B1 on IKE contains parent TA number
  const b1Cash = cashRows.find((r) => r.rowNumber === 1 && r.cells.A === 'Account number')?.cells.B;
  const externalAccountId = (b1Cash || fnMatch?.[2] || baseName.replace(/\.[^.]+$/, '')).trim();

  // Inspect Cash Operations Product values & Open Positions summary currency
  let ikeCount = 0;
  let ikzeCount = 0;
  let totalProductRows = 0;
  for (const r of cashRows) {
    if (r.rowNumber < 6) continue;
    const prod = (r.cells.I ?? '').trim().toUpperCase();
    if (!prod) continue;
    totalProductRows++;
    if (prod === 'IKE') ikeCount++;
    if (prod === 'IKZE') ikzeCount++;
  }

  let taxWrapper: TaxWrapper = 'standard';
  if (fnMatch?.[1].toUpperCase() === 'IKE' || (totalProductRows > 0 && ikeCount === totalProductRows)) {
    taxWrapper = 'ike';
  } else if (
    fnMatch?.[1].toUpperCase() === 'IKZE' ||
    (totalProductRows > 0 && ikzeCount === totalProductRows)
  ) {
    taxWrapper = 'ikze';
  }

  let currency = 'PLN';
  for (const r of openRows) {
    if (r.rowNumber >= 5 && r.rowNumber <= 9 && r.cells.D && /^[A-Z]{3}$/.test(r.cells.D.trim())) {
      currency = r.cells.D.trim().toUpperCase();
      break;
    }
  }
  if (fnMatch) {
    const prefix = fnMatch[1].toUpperCase();
    if (prefix === 'USD' || prefix === 'EUR' || prefix === 'GBP' || prefix === 'PLN') {
      currency = prefix;
    } else if (prefix === 'IKE' || prefix === 'IKZE') {
      currency = 'PLN';
    }
  }

  const accountName =
    taxWrapper === 'ike'
      ? `XTB IKE (${currency})`
      : taxWrapper === 'ikze'
        ? `XTB IKZE (${currency})`
        : `XTB ${currency}`;

  return { externalAccountId, currency, taxWrapper, accountName };
}

export async function parseXtbXlsxWorkbook(
  buffer: Buffer,
  fileName: string
): Promise<ParsedXtbWorkbook> {
  const sheets = await readXlsxSheets(buffer);
  const cashRows = sheets.get('Cash Operations') ?? [];
  const closedRows = sheets.get('Closed Positions') ?? [];
  const openRows = sheets.get('Open Positions') ?? [];

  if (cashRows.length === 0) {
    throw new Error(`Brak arkusza "Cash Operations" w pliku ${fileName}`);
  }

  const meta = inferAccountDefaults(fileName, cashRows, openRows);

  // Locate header row in Cash Operations
  const cashHeaderIdx = cashRows.findIndex(
    (r) =>
      r.cells.A?.trim().toLowerCase() === 'type' &&
      r.cells.B?.trim().toLowerCase() === 'instrument' &&
      r.cells.C?.trim().toLowerCase() === 'ticker'
  );
  if (cashHeaderIdx < 0) {
    throw new Error(`Nie znaleziono nagłówków tabeli "Cash Operations" w pliku ${fileName}`);
  }

  const cashCols = buildColIndex(cashRows[cashHeaderIdx].cells);
  const getCol = (cells: Record<string, string>, name: string, fallback: string) =>
    cells[cashCols.get(name) ?? fallback] ?? '';

  const transactions: ParsedXtbTransaction[] = [];
  const instrumentMap = new Map<string, MappedInstrumentMeta & { name: string }>();
  const buyPositionIds = new Set<string>();
  const unmatchedRows: { rowNumber: number; type: string; comment: string }[] = [];
  let expectedCashBalance: number | null = null;
  let computedCashBalance = 0;

  for (let i = cashHeaderIdx + 1; i < cashRows.length; i++) {
    const row = cashRows[i];
    const rawType = getCol(row.cells, 'type', 'A').trim();
    if (!rawType) continue;

    const amountVal = parseNumber(getCol(row.cells, 'amount', 'F'));
    if (rawType.toLowerCase() === 'total' || rawType.toLowerCase() === 'suma') {
      expectedCashBalance = amountVal;
      continue;
    }

    const mappedType = mapOperationType(rawType);
    const comment = getCol(row.cells, 'comment', 'H').trim();
    if (!mappedType) {
      unmatchedRows.push({ rowNumber: row.rowNumber, type: rawType, comment });
      continue;
    }

    const instrumentName = getCol(row.cells, 'instrument', 'B').trim() || null;
    const rawTicker = getCol(row.cells, 'ticker', 'C').trim().toUpperCase() || null;
    const rawCategory = getCol(row.cells, 'category', 'D').trim() || null;
    const executedAt = excelSerialToIso(getCol(row.cells, 'time', 'E'));
    const externalId = getCol(row.cells, 'id', 'G').trim() || `row-${row.rowNumber}`;
    const product = getCol(row.cells, 'product', 'I').trim() || null;
    const positionId = getCol(row.cells, 'position id', 'J').trim() || null;

    if (!executedAt || amountVal === null) {
      unmatchedRows.push({ rowNumber: row.rowNumber, type: rawType, comment });
      continue;
    }

    let quantity: number | null = null;
    let unitPrice: number | null = null;
    let fxRate: number | null = null;
    let counterpartyAccountExt: string | null = null;

    if (mappedType === 'buy' || mappedType === 'sell') {
      const parsedTrade = parseXtbTradeComment(comment);
      if (!parsedTrade) {
        unmatchedRows.push({ rowNumber: row.rowNumber, type: rawType, comment });
        continue;
      }
      quantity = parsedTrade.quantity;
      unitPrice = parsedTrade.unitPrice;
      if (mappedType === 'buy' && positionId) {
        buyPositionIds.add(positionId);
      }
    } else if (mappedType === 'transfer') {
      const parsedTr = parseXtbTransferComment(comment, meta.externalAccountId);
      counterpartyAccountExt = parsedTr.counterpartyAccountExt;
      fxRate = parsedTr.fxRate;
    } else if (mappedType === 'ike_deposit') {
      const accMatch = comment.match(/account with id\s+(\d+)/i);
      if (accMatch && accMatch[1] !== meta.externalAccountId) {
        counterpartyAccountExt = accMatch[1];
      }
    }

    if (rawTicker) {
      const existing = instrumentMap.get(rawTicker);
      if (!existing) {
        const instMeta = mapXtbTicker(rawTicker, rawCategory, meta.currency);
        instrumentMap.set(rawTicker, {
          ...instMeta,
          name: instrumentName ?? rawTicker,
        });
      }
    }

    computedCashBalance += amountVal;
    transactions.push({
      externalId,
      positionId,
      executedAt,
      type: mappedType,
      brokerTicker: rawTicker,
      instrumentName,
      rawCategory,
      product,
      quantity,
      unitPrice,
      amount: amountVal,
      currency: meta.currency,
      fxRate,
      counterpartyAccountExt,
      comment: comment || null,
      rawPayload: { ...row.cells },
    });
  }

  // Synthesize spin-off entries from Closed Positions & Open Positions where Purchase Value = 0
  let spinoffsSynthesized = 0;
  const seenSpinoffKeys = new Set<string>();

  const closedHeaderIdx = closedRows.findIndex(
    (r) =>
      r.cells.A?.trim().toLowerCase() === 'instrument' &&
      r.cells.B?.trim().toLowerCase() === 'ticker' &&
      r.cells.C?.trim().toLowerCase() === 'category'
  );
  if (closedHeaderIdx >= 0) {
    const cCols = buildColIndex(closedRows[closedHeaderIdx].cells);
    const getC = (cells: Record<string, string>, name: string, fb: string) =>
      cells[cCols.get(name) ?? fb] ?? '';

    for (let i = closedHeaderIdx + 1; i < closedRows.length; i++) {
      const row = closedRows[i];
      const cat = getC(row.cells, 'category', 'C').trim();
      const rowType = getC(row.cells, 'type', 'D').trim().toUpperCase();
      if (cat.toUpperCase() === 'CFD' || rowType !== 'BUY') continue;

      const ticker = getC(row.cells, 'ticker', 'B').trim().toUpperCase();
      const posId = getC(row.cells, 'position id', 'X').trim();
      const purchaseVal = parseNumber(getC(row.cells, 'purchase value', 'M'));
      const comment = getC(row.cells, 'comment', 'Y').trim();
      const volume = parseNumber(getC(row.cells, 'volume', 'E'));
      const openTime = excelSerialToIso(getC(row.cells, 'open time (utc)', 'G'));
      const name = getC(row.cells, 'instrument', 'A').trim();
      const product = getC(row.cells, 'product', 'J').trim() || null;

      const isZeroCostSpinoff =
        (purchaseVal === 0 || /spin-?off/i.test(comment)) &&
        posId !== '' &&
        !buyPositionIds.has(posId);

      if (isZeroCostSpinoff && ticker && volume && volume > 0 && openTime) {
        const spinoffExtId = `spinoff:${posId}:${row.rowNumber}`;
        if (!seenSpinoffKeys.has(spinoffExtId)) {
          seenSpinoffKeys.add(spinoffExtId);
          spinoffsSynthesized++;
          if (!instrumentMap.has(ticker)) {
            const instMeta = mapXtbTicker(ticker, cat, meta.currency);
            instrumentMap.set(ticker, { ...instMeta, name: name || ticker });
          }
          transactions.push({
            externalId: spinoffExtId,
            positionId: posId,
            executedAt: openTime,
            type: 'spinoff',
            brokerTicker: ticker,
            instrumentName: name || ticker,
            rawCategory: cat,
            product,
            quantity: volume,
            unitPrice: 0,
            amount: 0,
            currency: meta.currency,
            fxRate: null,
            counterpartyAccountExt: null,
            comment: comment || 'Spin-off (auto)',
            rawPayload: { ...row.cells },
          });
        }
      }
    }
  }

  // Extract Open Positions (both for reconciliation and latest XTB snapshot prices)
  const openPositionsMap = new Map<string, ParsedOpenPosition>();
  const openHeaderIdx = openRows.findIndex(
    (r) =>
      r.cells.A?.trim().toLowerCase() === 'product' &&
      r.cells.B?.trim().toLowerCase() === 'instrument/position' &&
      r.cells.C?.trim().toLowerCase() === 'ticker'
  );
  const categoryByTickerFromOpenSummary = new Map<string, { name: string; category: string }>();

  if (openHeaderIdx >= 0) {
    const oCols = buildColIndex(openRows[openHeaderIdx].cells);
    const getO = (cells: Record<string, string>, name: string, fb: string) =>
      cells[oCols.get(name) ?? fb] ?? '';

    for (let i = openHeaderIdx + 1; i < openRows.length; i++) {
      const row = openRows[i];
      const ticker = getO(row.cells, 'ticker', 'C').trim().toUpperCase();
      if (!ticker) continue;
      const rowType = getO(row.cells, 'type', 'E').trim().toUpperCase();
      const instrOrPos = getO(row.cells, 'instrument/position', 'B').trim();
      const cat = getO(row.cells, 'category', 'D').trim();

      if (rowType === '') {
        // Grouped ticker summary row
        categoryByTickerFromOpenSummary.set(ticker, { name: instrOrPos, category: cat });
        continue;
      }

      if (rowType !== 'BUY') continue;
      const volume = parseNumber(getO(row.cells, 'volume', 'F')) ?? 0;
      const value = parseNumber(getO(row.cells, 'value', 'G'));
      const currentPrice = parseNumber(getO(row.cells, 'current price', 'H'));
      const openPrice = parseNumber(getO(row.cells, 'open price', 'I'));
      const openTime = excelSerialToIso(getO(row.cells, 'open time (utc)', 'J'));
      const product = getO(row.cells, 'product', 'A').trim() || null;

      // Also check for active zero-cost spin-offs in Open Positions
      if (
        openPrice !== null &&
        openPrice <= 0.001 &&
        instrOrPos &&
        !buyPositionIds.has(instrOrPos) &&
        volume > 0 &&
        openTime
      ) {
        const spinoffExtId = `spinoff:${instrOrPos}:${row.rowNumber}`;
        if (!seenSpinoffKeys.has(spinoffExtId)) {
          seenSpinoffKeys.add(spinoffExtId);
          spinoffsSynthesized++;
          transactions.push({
            externalId: spinoffExtId,
            positionId: instrOrPos,
            executedAt: openTime,
            type: 'spinoff',
            brokerTicker: ticker,
            instrumentName: categoryByTickerFromOpenSummary.get(ticker)?.name ?? ticker,
            rawCategory: categoryByTickerFromOpenSummary.get(ticker)?.category ?? cat ?? null,
            product,
            quantity: volume,
            unitPrice: 0,
            amount: 0,
            currency: meta.currency,
            fxRate: null,
            counterpartyAccountExt: null,
            comment: 'Spin-off (open position)',
            rawPayload: { ...row.cells },
          });
        }
      }

      const summaryMeta = categoryByTickerFromOpenSummary.get(ticker);
      const existing = openPositionsMap.get(ticker) ?? {
        brokerTicker: ticker,
        instrumentName: summaryMeta?.name ?? ticker,
        rawCategory: summaryMeta?.category ?? (cat || null),
        volume: 0,
        currentPrice,
        marketValue: 0,
      };
      existing.volume += volume;
      if (currentPrice !== null) existing.currentPrice = currentPrice;
      if (value !== null) existing.marketValue = (existing.marketValue ?? 0) + value;
      openPositionsMap.set(ticker, existing);
    }
  }

  // Reconcile ledger quantities vs Open Positions
  const ledgerQtyByTicker = new Map<string, number>();
  for (const tx of transactions) {
    if (!tx.brokerTicker || tx.quantity === null) continue;
    if (mapXtbCategory(tx.rawCategory) === 'cfd') continue;
    if (tx.type === 'buy' || tx.type === 'spinoff') {
      ledgerQtyByTicker.set(
        tx.brokerTicker,
        (ledgerQtyByTicker.get(tx.brokerTicker) ?? 0) + tx.quantity
      );
    } else if (tx.type === 'sell') {
      ledgerQtyByTicker.set(
        tx.brokerTicker,
        (ledgerQtyByTicker.get(tx.brokerTicker) ?? 0) - tx.quantity
      );
    }
  }

  const allTickers = new Set([...ledgerQtyByTicker.keys(), ...openPositionsMap.keys()]);
  const qtyMismatches: WorkbookReconciliation['qtyMismatches'] = [];
  for (const tk of allTickers) {
    const ledgerQty = ledgerQtyByTicker.get(tk) ?? 0;
    const openPosQty = openPositionsMap.get(tk)?.volume ?? 0;
    const diff = Math.abs(ledgerQty - openPosQty);
    if (diff > 0.0005) {
      qtyMismatches.push({
        ticker: tk,
        ledgerQty: Number(ledgerQty.toFixed(6)),
        openPosQty: Number(openPosQty.toFixed(6)),
        diff: Number(diff.toFixed(6)),
      });
    }
  }

  const cashDiff =
    expectedCashBalance !== null
      ? Number(Math.abs(computedCashBalance - expectedCashBalance).toFixed(4))
      : null;

  const isBalanced =
    unmatchedRows.length === 0 &&
    qtyMismatches.length === 0 &&
    (cashDiff === null || cashDiff <= 0.02);

  return {
    fileName,
    externalAccountId: meta.externalAccountId,
    accountName: meta.accountName,
    currency: meta.currency,
    taxWrapper: meta.taxWrapper,
    transactions,
    instruments: [...instrumentMap.values()],
    openPositions: [...openPositionsMap.values()],
    reconciliation: {
      expectedCashBalance,
      computedCashBalance: Number(computedCashBalance.toFixed(4)),
      cashDiff,
      openPositionsChecked: allTickers.size,
      qtyMismatches,
      unmatchedRows,
      spinoffsSynthesized,
      isBalanced,
    },
  };
}

function splitCsvLine(line: string, delimiter: string): string[] {
  const result: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      result.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  result.push(cur);
  return result;
}

export function parseXtbCsv(csvText: string, fileName: string): ParsedXtbWorkbook {
  const lines = csvText
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .filter((l) => l.trim() !== '');
  if (lines.length < 2) {
    throw new Error(`Pusty plik CSV: ${fileName}`);
  }

  const delimiter = lines[0].includes(';') && !lines[0].includes(',') ? ';' : ',';
  const headerIdx = lines.findIndex((l) => {
    const lower = l.toLowerCase();
    return (
      (lower.includes('type') || lower.includes('typ')) &&
      (lower.includes('amount') || lower.includes('kwota'))
    );
  });
  if (headerIdx < 0) {
    throw new Error(`Nie rozpoznano nagłówków CSV XTB w pliku ${fileName}`);
  }

  const headers = splitCsvLine(lines[headerIdx], delimiter).map((h) => h.trim().toLowerCase());
  const idxOf = (...candidates: string[]) =>
    candidates.map((c) => headers.indexOf(c)).find((i) => i >= 0) ?? -1;

  const colType = idxOf('type', 'typ');
  const colInst = idxOf('instrument');
  const colTicker = idxOf('ticker', 'symbol');
  const colCategory = idxOf('category', 'kategoria');
  const colTime = idxOf('time', 'czas');
  const colAmount = idxOf('amount', 'kwota');
  const colId = idxOf('id');
  const colComment = idxOf('comment', 'komentarz');
  const colProduct = idxOf('product', 'produkt', 'źródło');
  const colPosId = idxOf('position id', 'id pozycji');

  const baseName = fileName.split('/').pop() ?? fileName;
  const fnMatch = baseName.match(/^(USD|PLN|EUR|GBP|IKE|IKZE)_(\d+)_/i);
  const currency =
    fnMatch && ['USD', 'EUR', 'GBP', 'PLN'].includes(fnMatch[1].toUpperCase())
      ? fnMatch[1].toUpperCase()
      : 'PLN';
  const taxWrapper: TaxWrapper =
    fnMatch?.[1].toUpperCase() === 'IKE'
      ? 'ike'
      : fnMatch?.[1].toUpperCase() === 'IKZE'
        ? 'ikze'
        : 'standard';
  const externalAccountId = fnMatch?.[2] ?? 'csv-xtb';

  const transactions: ParsedXtbTransaction[] = [];
  const instrumentMap = new Map<string, MappedInstrumentMeta & { name: string }>();
  const unmatchedRows: { rowNumber: number; type: string; comment: string }[] = [];
  let expectedCashBalance: number | null = null;
  let computedCashBalance = 0;

  for (let i = headerIdx + 1; i < lines.length; i++) {
    const cols = splitCsvLine(lines[i], delimiter);
    const rawType = (cols[colType] ?? '').trim();
    if (!rawType) continue;
    const amount = parseNumber(cols[colAmount]);
    if (rawType.toLowerCase() === 'total' || rawType.toLowerCase() === 'suma') {
      expectedCashBalance = amount;
      continue;
    }

    const mappedType = mapOperationType(rawType);
    const comment = (colComment >= 0 ? cols[colComment] : '').trim();
    const executedAt = excelSerialToIso(colTime >= 0 ? cols[colTime] : '');

    if (!mappedType || !executedAt || amount === null) {
      unmatchedRows.push({ rowNumber: i + 1, type: rawType, comment });
      continue;
    }

    const ticker = (colTicker >= 0 ? cols[colTicker] : '').trim().toUpperCase() || null;
    const instrumentName = (colInst >= 0 ? cols[colInst] : '').trim() || null;
    const rawCategory = (colCategory >= 0 ? cols[colCategory] : '').trim() || null;
    const externalId = (colId >= 0 ? cols[colId] : '').trim() || `csv-${i + 1}`;
    const product = (colProduct >= 0 ? cols[colProduct] : '').trim() || null;
    const positionId = (colPosId >= 0 ? cols[colPosId] : '').trim() || null;

    let quantity: number | null = null;
    let unitPrice: number | null = null;
    let fxRate: number | null = null;
    let counterpartyAccountExt: string | null = null;

    if (mappedType === 'buy' || mappedType === 'sell') {
      const parsed = parseXtbTradeComment(comment);
      if (!parsed) {
        unmatchedRows.push({ rowNumber: i + 1, type: rawType, comment });
        continue;
      }
      quantity = parsed.quantity;
      unitPrice = parsed.unitPrice;
    } else if (mappedType === 'transfer') {
      const tr = parseXtbTransferComment(comment, externalAccountId);
      fxRate = tr.fxRate;
      counterpartyAccountExt = tr.counterpartyAccountExt;
    }

    if (ticker && !instrumentMap.has(ticker)) {
      const meta = mapXtbTicker(ticker, rawCategory, currency);
      instrumentMap.set(ticker, { ...meta, name: instrumentName ?? ticker });
    }

    computedCashBalance += amount;
    transactions.push({
      externalId,
      positionId,
      executedAt,
      type: mappedType,
      brokerTicker: ticker,
      instrumentName,
      rawCategory,
      product,
      quantity,
      unitPrice,
      amount,
      currency,
      fxRate,
      counterpartyAccountExt,
      comment: comment || null,
      rawPayload: Object.fromEntries(headers.map((h, idx) => [h, cols[idx] ?? ''])),
    });
  }

  const cashDiff =
    expectedCashBalance !== null
      ? Number(Math.abs(computedCashBalance - expectedCashBalance).toFixed(4))
      : null;

  return {
    fileName,
    externalAccountId,
    accountName:
      taxWrapper === 'ike' ? `XTB IKE (${currency})` : `XTB ${currency}`,
    currency,
    taxWrapper,
    transactions,
    instruments: [...instrumentMap.values()],
    openPositions: [],
    reconciliation: {
      expectedCashBalance,
      computedCashBalance: Number(computedCashBalance.toFixed(4)),
      cashDiff,
      openPositionsChecked: 0,
      qtyMismatches: [],
      unmatchedRows,
      spinoffsSynthesized: 0,
      isBalanced: unmatchedRows.length === 0 && (cashDiff === null || cashDiff <= 0.02),
    },
  };
}

export async function parseXtbUpload(
  buffer: Buffer,
  fileName: string
): Promise<ParsedXtbUpload> {
  const fileSha256 = crypto.createHash('sha256').update(buffer).digest('hex');
  const lower = fileName.toLowerCase();

  if (lower.endsWith('.zip')) {
    const zip = await JSZip.loadAsync(buffer);
    const entries = Object.values(zip.files).filter(
      (f) => !f.dir && (f.name.toLowerCase().endsWith('.xlsx') || f.name.toLowerCase().endsWith('.csv'))
    );
    if (entries.length === 0) {
      throw new Error('Archiwum ZIP nie zawiera plików .xlsx ani .csv');
    }
    const workbooks: ParsedXtbWorkbook[] = [];
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      const entryBuf = await entry.async('nodebuffer');
      if (entry.name.toLowerCase().endsWith('.xlsx')) {
        workbooks.push(await parseXtbXlsxWorkbook(entryBuf, entry.name));
      } else {
        workbooks.push(parseXtbCsv(entryBuf.toString('utf8'), entry.name));
      }
    }
    return { fileSha256, workbooks };
  }

  if (lower.endsWith('.xlsx')) {
    return {
      fileSha256,
      workbooks: [await parseXtbXlsxWorkbook(buffer, fileName)],
    };
  }

  if (lower.endsWith('.csv')) {
    return {
      fileSha256,
      workbooks: [parseXtbCsv(buffer.toString('utf8'), fileName)],
    };
  }

  throw new Error('Nieobsługiwany format pliku. Wrzuć .zip, .xlsx lub .csv wyeksportowany z XTB.');
}
