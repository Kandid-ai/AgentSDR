import * as XLSX from "xlsx";
import * as cptable from "xlsx/dist/cpexcel.full.mjs";

/**
 * SheetJS 0.20 (installed from cdn.sheetjs.com, as SheetJS no longer
 * publishes to npm) does not bundle its codepage tables. Without them a
 * legacy .xls, or a CSV that is not UTF-8, reads non-ASCII text (accents,
 * Devanagari) wrongly. Every module that READS an uploaded spreadsheet
 * imports this once for its side effect. Server-only: the tables are
 * ~470 KB, and no browser code parses spreadsheets.
 */
XLSX.set_cptable(cptable);
