import { BadRequestException } from '@nestjs/common';
import { parse } from 'csv-parse/sync';
import { SaxesParser } from 'saxes';
import type { SaxesTagNS } from 'saxes';
import { TextDecoder } from 'node:util';
import { fromBufferPromise } from 'yauzl';

export const uploadLimit = 256 * 1024;
export const maxImportRows = 100;
const xmlLimit = 4 * 1024 * 1024;
export const headers = [
  'internalCode', 'sku', 'name', 'description', 'posDescription', 'categoryCode', 'subcategoryCode',
  'brand', 'baseUnitCode', 'kind', 'sellingMode', 'gtin', 'cost', 'price',
] as const;
export type Column = typeof headers[number];
type Cell = { value: string; text: boolean };
export type FileRow = { line: number; cells: Cell[] };
const empty = { value: '', text: true };

function invalid() { return new BadRequestException('Arquivo inválido ou fora dos limites do modelo.'); }

function decode(buffer: Buffer) {
  return new TextDecoder('utf-8', { fatal: true }).decode(buffer);
}

function xml(data: Buffer, open: (tag: SaxesTagNS) => void, close?: (tag: SaxesTagNS) => void, chars?: (text: string) => void) {
  const parser = new SaxesParser({ xmlns: true });
  let depth = 0;
  parser.on('error', () => { throw invalid(); });
  parser.on('doctype', () => { throw invalid(); });
  parser.on('opentag', (tag) => {
    if (++depth > 40 || ['f', 'definedName'].includes(tag.local)) throw invalid();
    open(tag);
  });
  parser.on('closetag', (tag) => { close?.(tag); depth--; });
  if (chars) {
    parser.on('text', chars);
    parser.on('cdata', chars);
  }
  parser.write(decode(data)).close();
}

function attr(tag: SaxesTagNS, name: string) {
  return Object.values(tag.attributes).find((attribute) => attribute.local === name)?.value;
}

async function unzip(bytes: Buffer) {
  const zip = await fromBufferPromise(bytes, { lazyEntries: true, autoClose: false, strictFileNames: true, validateEntrySizes: true });
  const files = new Map<string, Buffer>();
  let size = 0;
  let count = 0;
  try {
    for await (const entry of zip.eachEntry()) {
      const name = entry.fileName;
      size += entry.uncompressedSize;
      if (++count > 70 || size > xmlLimit || files.has(name)
        || /(?:vba|activex|externallinks|embeddings|macrosheets)/i.test(name)) throw invalid();
      if (!(name.endsWith('.xml') || name.endsWith('.rels'))) continue;
      const stream = await zip.openReadStreamPromise(entry);
      const chunks: Buffer[] = [];
      for await (const chunk of stream as AsyncIterable<Buffer>) chunks.push(chunk);
      const data = Buffer.concat(chunks);
      if (name.endsWith('.rels') || name === '[Content_Types].xml') {
        xml(data, (tag) => {
          if (attr(tag, 'TargetMode')?.toLowerCase() === 'external'
            || /macroenabled/i.test(attr(tag, 'ContentType') ?? '')) throw invalid();
        });
      }
      files.set(name, data);
    }
  } finally { zip.close(); }
  return files;
}

async function xlsx(bytes: Buffer, columns: number): Promise<FileRow[]> {
  const parts = await unzip(bytes);
  const workbook = parts.get('xl/workbook.xml');
  const relationships = parts.get('xl/_rels/workbook.xml.rels');
  if (!workbook || !relationships) throw invalid();
  const sheetIds: string[] = [];
  xml(workbook, (tag) => {
    if (tag.local === 'sheet') sheetIds.push(attr(tag, 'id') ?? '');
  });
  if (sheetIds.length !== 1 || !sheetIds[0]) throw invalid();
  const targets: string[] = [];
  xml(relationships, (tag) => {
    if (tag.local === 'Relationship' && attr(tag, 'Id') === sheetIds[0]
      && attr(tag, 'Type')?.endsWith('/worksheet')) targets.push(attr(tag, 'Target') ?? '');
  });
  if (targets.length !== 1 || !/^(?:\/xl\/)?worksheets\/[\w.-]+\.xml$/.test(targets[0])) throw invalid();
  const sheet = parts.get(targets[0].startsWith('/') ? targets[0].slice(1) : 'xl/' + targets[0]);
  if (!sheet) throw invalid();

  const strings: string[] = [];
  const shared = parts.get('xl/sharedStrings.xml');
  if (shared) {
    let value = '';
    let inText = false;
    xml(shared, (tag) => {
      if (tag.local === 'si') value = '';
      if (tag.local === 't') inText = true;
    }, (tag) => {
      if (tag.local === 't') inText = false;
      if (tag.local === 'si') {
        if (strings.length >= 3000 || value.length > 4096) throw invalid();
        strings.push(value);
      }
    }, (text) => { if (inText) value += text; });
  }

  const rows: FileRow[] = [];
  let row: FileRow | undefined;
  let cell: { column: number; kind: string; value: string } | undefined;
  let reading = false;
  let lastLine = 0;
  let lastColumn = -1;
  xml(sheet, (tag) => {
    if (tag.local === 'row') {
      const line = Number(attr(tag, 'r') ?? lastLine + 1);
      if (row || !Number.isInteger(line) || line <= lastLine || line > 10_000) throw invalid();
      row = { line, cells: Array<Cell>(columns).fill(empty) };
      lastLine = line;
      lastColumn = -1;
    }
    if (tag.local === 'c') {
      const ref = /^([A-N])([1-9]\d*)$/.exec(attr(tag, 'r') ?? '');
      if (!row || cell || !ref || Number(ref[2]) !== row.line) throw invalid();
      const column = ref[1].charCodeAt(0) - 65;
      const kind = attr(tag, 't') ?? 'n';
      if (column >= columns || column <= lastColumn || !['inlineStr', 's', 'str', 'n'].includes(kind)) throw invalid();
      lastColumn = column;
      cell = { column, kind, value: '' };
    }
    if (tag.local === 'v' || tag.local === 't') reading = true;
  }, (tag) => {
    if (tag.local === 'v' || tag.local === 't') reading = false;
    if (tag.local === 'c' && cell && row) {
      const { column, kind, value } = cell;
      if (kind === 's' && (!/^\d+$/.test(value) || strings[Number(value)] === undefined)) throw invalid();
      const resolved = kind === 's' ? strings[Number(value)] : value;
      if (resolved.length > 4096) throw invalid();
      row.cells[column] = { value: resolved, text: kind !== 'n' };
      cell = undefined;
    }
    if (tag.local === 'row' && row) {
      if (row.cells.some((item) => item.value.trim())) rows.push(row);
      if (rows.length > maxImportRows + 1) throw invalid();
      row = undefined;
    }
  }, (value) => { if (reading && cell) cell.value += value; });
  return rows;
}

export async function parseImport(name: string, bytes: Buffer, expectedHeaders: readonly string[] = headers) {
  try {
    if (!bytes.length || bytes.length > uploadLimit) throw invalid();
    let rows: FileRow[];
    if (/\.csv$/i.test(name)) {
      const records = parse(decode(bytes), { bom: true, skip_empty_lines: true, max_record_size: 16_384 }) as string[][];
      rows = records.map((record, i) => ({ line: i + 1, cells: record.map((value) => ({ value, text: true })) }));
    } else if (/\.xlsx$/i.test(name)) rows = await xlsx(bytes, expectedHeaders.length);
    else throw invalid();
    const heading = rows.shift();
    if (!heading || heading.cells.length !== expectedHeaders.length
      || !expectedHeaders.every((header, index) => heading.cells[index]?.value.trim() === header)
      || rows.length < 1 || rows.length > maxImportRows) throw invalid();
    return rows;
  } catch {
    throw invalid();
  }
}
