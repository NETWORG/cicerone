#!/usr/bin/env node
/**
 * One-off, local-only maintenance script. NOT deployed with the Functions
 * app (lives outside src/, not referenced by package.json's build/start).
 *
 * Background: before this fix, every upload through /photos stamped
 * `capturedAt` with the upload-time clock (`new Date().toISOString()`)
 * instead of reading it from the photo's EXIF data - see photos.ts's
 * `readExifMetadata`/`uploadOne` for the live fix. Anyone who uploaded a
 * photo well after taking it (patchy signal, catching up once back at the
 * hotel, etc) ended up with that photo mis-filed under the *upload* day
 * instead of the day it was actually taken - e.g. the "Daily distance"
 * card's photo button only shows for days with a matching post.
 *
 * This script re-derives the real capture date for every already-uploaded
 * photo by re-reading its EXIF data from Blob Storage, and corrects just
 * the `capturedAt` field in Table Storage (a `Merge` update - the exact
 * same safe, single-field-only pattern already used by the app's own
 * mediaItemPatch.ts). It never touches `lat`/`lon`/`blobUrl`/anything
 * else, and never deletes any row or blob - there is no way for it to
 * lose data, only to correct one field.
 *
 * Only rows that still look like the pre-fix bug are auto-corrected: the
 * bug always stamped `capturedAt` to the same instant as `uploadedAt`, so
 * a row is only touched when the two are still within a few minutes of
 * each other. A photo someone already corrected by hand (mediaItemPatch)
 * will have a `capturedAt` that diverges from `uploadedAt` on its own and
 * is left untouched, logged as "needs review" instead - this script never
 * second-guesses a deliberate manual correction, even if that correction
 * doesn't match what EXIF says (e.g. the camera's clock itself was wrong).
 * Each write is conditioned on the row's `etag` at list time, so a
 * concurrent edit (e.g. the uploader fixing the same row by hand while
 * this runs) is reported as a conflict rather than silently overwritten.
 *
 * Safe to re-run any number of times (idempotent) - it just recomputes
 * the same answer and no-ops once nothing differs.
 *
 * Usage (run locally, never deployed):
 *   AZURE_STORAGE_CONNECTION_STRING="<production connection string>" \
 *     node api/scripts/backfill-captured-at.js [--trip=transalpine-2026] [--apply] [--concurrency=4]
 *
 * Without --apply this is a dry run: it only prints what it *would*
 * change. Review that output, then re-run with --apply to actually write
 * the corrected dates. Exits with a nonzero status if any row failed to
 * read or write, so a bad run can't look like a clean success.
 */

const { TableClient } = require('@azure/data-tables');
const { BlobServiceClient } = require('@azure/storage-blob');

const TABLE_NAME = 'mediaPosts'; // must match api/src/mediaTable.ts
const CONTAINER_NAME = 'media'; // must match api/src/mediaBlob.ts
const FALLBACK_TRIP_ID = 'transalpine-2026'; // must match api/src/tripId.ts
const HEAD_READ_BYTES = 262144; // same head-read size the browser uses (photos.ts)
const DATE_DIFF_TOLERANCE_MS = 60_000; // ignore sub-minute drift, not worth touching
// The pre-fix bug set capturedAt = uploadedAt in the very same request, so
// a generous tolerance still safely distinguishes "still carries the bug"
// from "already corrected to some other, deliberately different value".
const UPLOAD_STAMP_TOLERANCE_MS = 5 * 60 * 1000;

function parseArgs(argv) {
  const args = { apply: false, trip: undefined, concurrency: 4 };
  for (const arg of argv) {
    if (arg === '--apply') args.apply = true;
    else if (arg.startsWith('--trip=')) args.trip = arg.slice('--trip='.length);
    else if (arg.startsWith('--concurrency=')) args.concurrency = Math.max(1, Number(arg.slice('--concurrency='.length)) || 4);
    else if (arg === '--help' || arg === '-h') args.help = true;
  }
  return args;
}

// --- Ported EXIF parsing (capture-date only - no GPS needed here) -
// deliberately mirrors the hand-rolled parser already proven in
// api/src/functions/photos.ts for GPS extraction, just reading DataViews
// backed by Node Buffers instead of browser FileReader results. Keep in
// sync with photos.ts if either changes. ---

function toDataView(buffer) {
  return new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
}

function readFourCc(view, offset) {
  return String.fromCharCode(
    view.getUint8(offset),
    view.getUint8(offset + 1),
    view.getUint8(offset + 2),
    view.getUint8(offset + 3),
  );
}

function readIsoBoxes(view, start, end) {
  const boxes = [];
  let offset = start;
  while (offset + 8 <= end) {
    const size = view.getUint32(offset, false);
    if (size === 1) break; // 64-bit box size - not needed for phone photos
    const boxEnd = size === 0 ? end : offset + size;
    if (boxEnd <= offset || boxEnd > end) break;
    boxes.push({ type: readFourCc(view, offset + 4), start: offset, end: boxEnd, dataStart: offset + 8 });
    offset = boxEnd;
  }
  return boxes;
}

function findIsoBox(boxes, type) {
  for (const box of boxes) {
    if (box.type === type) return box;
  }
  return null;
}

function findHeicExifItemId(view, iinfBox) {
  const version = view.getUint8(iinfBox.dataStart);
  const offset = iinfBox.dataStart + 4 + (version === 0 ? 2 : 4);
  const infeBoxes = readIsoBoxes(view, offset, iinfBox.end);
  for (const infe of infeBoxes) {
    if (infe.type !== 'infe') continue;
    const infeVersion = view.getUint8(infe.dataStart);
    let p = infe.dataStart + 4;
    let itemId;
    if (infeVersion >= 3) {
      itemId = view.getUint32(p, false);
      p += 4;
    } else {
      itemId = view.getUint16(p, false);
      p += 2;
    }
    p += 2; // item_protection_index
    if (p + 4 > infe.end) continue;
    if (readFourCc(view, p) === 'Exif') return itemId;
  }
  return null;
}

function findHeicItemExtent(view, ilocBox, targetItemId) {
  let offset = ilocBox.dataStart;
  const version = view.getUint8(offset);
  offset += 4;
  const sizesByte1 = view.getUint8(offset);
  offset += 1;
  const offsetSize = sizesByte1 >> 4;
  const lengthSize = sizesByte1 & 0x0f;
  const sizesByte2 = view.getUint8(offset);
  offset += 1;
  const baseOffsetSize = sizesByte2 >> 4;
  const indexSize = sizesByte2 & 0x0f;
  let itemCount;
  if (version < 2) {
    itemCount = view.getUint16(offset, false);
    offset += 2;
  } else {
    itemCount = view.getUint32(offset, false);
    offset += 4;
  }

  const readUint = (size) => {
    let value = 0;
    for (let i = 0; i < size; i++) {
      value = value * 256 + view.getUint8(offset);
      offset += 1;
    }
    return value;
  };

  for (let i = 0; i < itemCount; i++) {
    let itemId;
    if (version < 2) {
      itemId = view.getUint16(offset, false);
      offset += 2;
    } else {
      itemId = view.getUint32(offset, false);
      offset += 4;
    }
    let constructionMethod = 0;
    if (version === 1 || version === 2) {
      constructionMethod = view.getUint16(offset, false) & 0x0f;
      offset += 2;
    }
    offset += 2; // data_reference_index
    const baseOffset = readUint(baseOffsetSize);
    const extentCount = view.getUint16(offset, false);
    offset += 2;
    let firstExtent = null;
    for (let e = 0; e < extentCount; e++) {
      if ((version === 1 || version === 2) && indexSize > 0) readUint(indexSize);
      const extentOffset = readUint(offsetSize);
      const extentLength = readUint(lengthSize);
      if (!firstExtent) firstExtent = { offset: baseOffset + extentOffset, length: extentLength, constructionMethod };
    }
    if (itemId === targetItemId) return firstExtent;
  }
  return null;
}

function locateHeicExifExtent(view) {
  const topBoxes = readIsoBoxes(view, 0, view.byteLength);
  const metaBox = findIsoBox(topBoxes, 'meta');
  if (!metaBox) return null;
  const metaChildren = readIsoBoxes(view, metaBox.dataStart + 4, metaBox.end);
  const iinfBox = findIsoBox(metaChildren, 'iinf');
  const ilocBox = findIsoBox(metaChildren, 'iloc');
  if (!iinfBox || !ilocBox) return null;
  const exifItemId = findHeicExifItemId(view, iinfBox);
  if (exifItemId == null) return null;
  const extent = findHeicItemExtent(view, ilocBox, exifItemId);
  if (!extent || extent.constructionMethod !== 0) return null;
  return extent;
}

function readIfd(view, tiffStart, ifdOffset, little) {
  const count = view.getUint16(ifdOffset, little);
  const entries = {};
  for (let i = 0; i < count; i++) {
    const entryOffset = ifdOffset + 2 + i * 12;
    entries[view.getUint16(entryOffset, little)] = {
      count: view.getUint32(entryOffset + 4, little),
      valueOffset: entryOffset + 8,
    };
  }
  return entries;
}

function readAscii(view, tiffStart, entry, little) {
  const base = entry.count <= 4 ? entry.valueOffset : tiffStart + view.getUint32(entry.valueOffset, little);
  let str = '';
  for (let i = 0; i < entry.count; i++) {
    const code = view.getUint8(base + i);
    if (code === 0) break;
    str += String.fromCharCode(code);
  }
  return str;
}

// EXIF ASCII datetimes look like "2026:07:18 14:32:05" and almost never
// carry a timezone of their own - the (rare) separate Offset* tags are the
// only reliable source of one. Without an offset tag, the date/time is
// interpreted as UTC (via Date.UTC) rather than this machine's local
// timezone: that keeps the exact same EXIF string producing the exact same
// ISO value regardless of which operator's laptop runs this script, or
// what the original uploading browser did - see the matching comment in
// photos.ts's exifDateToIso. Rejects malformed calendar fields instead of
// letting `new Date(...)` silently roll them into a fabricated date.
function isValidExifCalendarDate(year, month, day, hour, minute, second) {
  if (month < 1 || month > 12) return false;
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59 || second < 0 || second > 59) return false;
  const daysInMonth = [31, (year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return day >= 1 && day <= daysInMonth[month - 1];
}

function exifDateToIso(raw, offsetRaw) {
  const match = /^(\d{4}):(\d{2}):(\d{2}) (\d{2}):(\d{2}):(\d{2})/.exec(raw || '');
  if (!match) return undefined;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);
  if (!isValidExifCalendarDate(year, month, day, hour, minute, second)) return undefined;
  if (year < 2000) return undefined;

  let offsetMinutes = 0;
  if (offsetRaw) {
    const offsetMatch = /^([+-])(\d{2}):(\d{2})$/.exec(offsetRaw);
    if (!offsetMatch) {
      // Present but unparseable - don't guess UTC for a tag that claims to
      // carry a real offset; let the caller fall back to the next date tag
      // (or upload-time) instead.
      return undefined;
    }
    const offsetHours = Number(offsetMatch[2]);
    const offsetMins = Number(offsetMatch[3]);
    if (offsetHours > 23 || offsetMins > 59) {
      // A value like "+02:99" or "+99:00" is corrupt, not a real timezone -
      // treating it literally could silently shift the result onto the
      // wrong UTC day. Reject the whole tag rather than apply a bogus
      // shift.
      return undefined;
    }
    offsetMinutes = (offsetHours * 60 + offsetMins) * (offsetMatch[1] === '-' ? -1 : 1);
  }
  const utcMs = Date.UTC(year, month - 1, day, hour, minute, second) - offsetMinutes * 60000;
  return new Date(utcMs).toISOString();
}

// Tries DateTimeOriginal (+ OffsetTimeOriginal) first, then
// DateTimeDigitized (+ OffsetTimeDigitized), then IFD0's own DateTime -
// whose offset, OffsetTime (0x9010), still lives in the Exif SubIFD (not
// IFD0), so that fallback still consults the SubIFD for its offset even
// though the date itself comes from IFD0. Each full tag pair is tried in
// its own right so an invalid higher-priority value doesn't block a usable
// fallback. Mirrors readExifDateTaken in photos.ts.
function readExifDateTaken(view, tiffStart, ifd0, little) {
  const readTag = (dateIfd, dateTag, offsetIfd, offsetTag) => {
    const dateEntry = dateIfd[dateTag];
    if (!dateEntry) return undefined;
    const offsetEntry = offsetIfd && offsetTag ? offsetIfd[offsetTag] : undefined;
    return exifDateToIso(
      readAscii(view, tiffStart, dateEntry, little),
      offsetEntry ? readAscii(view, tiffStart, offsetEntry, little) : undefined,
    );
  };

  const exifPointer = ifd0[0x8769];
  let exifIfd;
  if (exifPointer) {
    const exifIfdOffset = view.getUint32(exifPointer.valueOffset, little);
    exifIfd = readIfd(view, tiffStart, tiffStart + exifIfdOffset, little);
    const original = readTag(exifIfd, 0x9003, exifIfd, 0x9011);
    if (original) return original;
    const digitized = readTag(exifIfd, 0x9004, exifIfd, 0x9012);
    if (digitized) return digitized;
  }
  return readTag(ifd0, 0x0132, exifIfd, 0x9010);
}

function parseTiffCapturedAt(view, tiffStart) {
  const little = view.getUint16(tiffStart, false) === 0x4949;
  const ifd0Offset = view.getUint32(tiffStart + 4, little);
  const ifd0 = readIfd(view, tiffStart, tiffStart + ifd0Offset, little);
  return readExifDateTaken(view, tiffStart, ifd0, little);
}

function parseJpegCapturedAt(buffer) {
  const view = toDataView(buffer);
  if (view.byteLength < 4 || view.getUint16(0, false) !== 0xffd8) return undefined;
  let offset = 2;
  while (offset + 4 <= view.byteLength) {
    const marker = view.getUint16(offset, false);
    if ((marker & 0xff00) !== 0xff00) break;
    if (marker === 0xffd8 || marker === 0xffd9) { offset += 2; continue; }
    if (marker === 0xffda) break;
    const size = view.getUint16(offset + 2, false);
    if (marker === 0xffe1) {
      const sigOffset = offset + 4;
      if (
        sigOffset + 6 <= view.byteLength &&
        view.getUint8(sigOffset) === 0x45 &&
        view.getUint8(sigOffset + 1) === 0x78 &&
        view.getUint8(sigOffset + 2) === 0x69 &&
        view.getUint8(sigOffset + 3) === 0x66 &&
        view.getUint8(sigOffset + 4) === 0 &&
        view.getUint8(sigOffset + 5) === 0
      ) {
        return parseTiffCapturedAt(view, sigOffset + 6);
      }
    }
    offset += 2 + size;
  }
  return undefined;
}

function parseHeicCapturedAt(view) {
  if (view.byteLength < 8) return undefined;
  const tiffHeaderOffset = view.getUint32(0, false);
  const tiffStart = 4 + tiffHeaderOffset;
  if (tiffStart + 8 > view.byteLength) return undefined;
  return parseTiffCapturedAt(view, tiffStart);
}

// --- Blob Storage plumbing ---

async function downloadRange(containerClient, blobPath, offset, length) {
  const blobClient = containerClient.getBlobClient(blobPath);
  const response = await blobClient.download(offset, length);
  const chunks = [];
  await new Promise((resolve, reject) => {
    response.readableStreamBody.on('data', (chunk) => chunks.push(chunk));
    response.readableStreamBody.on('end', resolve);
    response.readableStreamBody.on('error', reject);
  });
  return Buffer.concat(chunks);
}

// Returns an ISO capture date, or undefined if none could be recovered -
// mirrors readExifMetadata() in photos.ts, but only the date half (no GPS
// needed for this backfill).
async function recoverCapturedAt(containerClient, blobPath) {
  const head = await downloadRange(containerClient, blobPath, 0, HEAD_READ_BYTES);
  if (head.length < 4) return undefined;
  const headView = toDataView(head);

  if (head.length >= 4 && headView.getUint16(0, false) === 0xffd8) {
    try {
      return parseJpegCapturedAt(head);
    } catch {
      return undefined;
    }
  }

  if (head.length >= 8 && readFourCc(headView, 4) === 'ftyp') {
    let extent;
    try {
      extent = locateHeicExifExtent(headView);
    } catch {
      return undefined;
    }
    if (!extent) return undefined;
    // Exif item bytes can live anywhere in the file (typically after the
    // head we already read) - fetch just that small, precisely located
    // range instead of the whole photo. Deliberately NOT caught here: if
    // this download fails, the Exif item is known to exist and we simply
    // couldn't fetch it, which is a real error worth surfacing (and
    // retrying/investigating), not the same as "no EXIF date found".
    const exifBuffer = await downloadRange(containerClient, blobPath, extent.offset, extent.length);
    try {
      return parseHeicCapturedAt(toDataView(exifBuffer));
    } catch {
      return undefined;
    }
  }

  return undefined;
}

// --- Minimal concurrency limiter (no new dependency) ---

// A stored/recovered pair counts as "already correct" only when they're
// both within a short tolerance AND agree on which calendar day (UTC) the
// photo falls on - a sub-minute drift straddling midnight (e.g. stored
// 00:00:10, recovered 23:59:50 the day before) must NOT be treated as a
// no-op, since postsForDay matches by date and these two values file the
// photo under different days.
function isSameCapture(storedMs, recoveredMs) {
  if (!Number.isFinite(storedMs) || !Number.isFinite(recoveredMs)) return false;
  if (Math.abs(recoveredMs - storedMs) > DATE_DIFF_TOLERANCE_MS) return false;
  return new Date(storedMs).toISOString().slice(0, 10) === new Date(recoveredMs).toISOString().slice(0, 10);
}

async function runWithConcurrency(items, limit, worker) {
  let index = 0;
  async function next() {
    while (index < items.length) {
      const i = index++;
      await worker(items[i], i);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, next));
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log(
      'Usage: AZURE_STORAGE_CONNECTION_STRING=... node api/scripts/backfill-captured-at.js ' +
        '[--trip=<tripId>] [--apply] [--concurrency=4]\n' +
        'Without --apply this is a dry run (prints planned changes only).',
    );
    return;
  }

  const connectionString = process.env.AZURE_STORAGE_CONNECTION_STRING;
  if (!connectionString) {
    console.error('Missing AZURE_STORAGE_CONNECTION_STRING environment variable.');
    process.exitCode = 1;
    return;
  }

  const tripId = args.trip || process.env.CURRENT_TRIP_ID || FALLBACK_TRIP_ID;
  console.log(`Trip: ${tripId}`);
  console.log(args.apply ? 'Mode: APPLY (will write corrected capturedAt values)' : 'Mode: DRY RUN (no writes - pass --apply to commit)');

  const tableClient = TableClient.fromConnectionString(connectionString, TABLE_NAME, {
    allowInsecureConnection: connectionString.includes('UseDevelopmentStorage=true'),
  });
  const blobService = BlobServiceClient.fromConnectionString(connectionString);
  const containerClient = blobService.getContainerClient(CONTAINER_NAME);

  const entities = [];
  for await (const entity of tableClient.listEntities({
    queryOptions: { filter: `PartitionKey eq '${tripId}'` },
  })) {
    entities.push(entity);
  }
  console.log(`Found ${entities.length} post(s) in partition '${tripId}'.`);

  const summary = {
    scanned: 0,
    videosSkipped: 0,
    noExifDate: 0,
    alreadyCorrect: 0,
    needsReview: 0,
    updated: 0,
    errors: 0,
  };

  await runWithConcurrency(entities, args.concurrency, async (entity) => {
    summary.scanned += 1;
    const { rowKey, mediaType, blobPath, capturedAt, uploadedAt, etag } = entity;

    if (mediaType === 'video') {
      summary.videosSkipped += 1;
      return;
    }

    let recovered;
    try {
      recovered = await recoverCapturedAt(containerClient, blobPath);
    } catch (error) {
      summary.errors += 1;
      console.error(`[error] ${rowKey} (${blobPath}): ${error && error.message ? error.message : error}`);
      return;
    }

    if (!recovered) {
      summary.noExifDate += 1;
      return;
    }

    const storedMs = new Date(capturedAt).getTime();
    const recoveredMs = new Date(recovered).getTime();

    if (isSameCapture(storedMs, recoveredMs)) {
      summary.alreadyCorrect += 1;
      return;
    }

    const uploadedMs = new Date(uploadedAt).getTime();
    const looksLikeUnfixedUploadStamp =
      Number.isFinite(storedMs) && Number.isFinite(uploadedMs) && Math.abs(storedMs - uploadedMs) <= UPLOAD_STAMP_TOLERANCE_MS;

    if (!looksLikeUnfixedUploadStamp) {
      // capturedAt already diverges from uploadedAt on its own - almost
      // certainly a deliberate correction (via mediaItemPatch) rather than
      // the pre-fix bug, even if it doesn't match what EXIF says (e.g. the
      // camera's own clock was wrong). Don't second-guess a human.
      summary.needsReview += 1;
      console.warn(
        `[needs-review] ${rowKey} (${blobPath}): stored capturedAt ${capturedAt} differs from both EXIF (${recovered}) ` +
          `and uploadedAt (${uploadedAt}) - doesn't look like the pre-fix upload-time stamp. Skipping; review by hand.`,
      );
      return;
    }

    console.log(`[${args.apply ? 'apply' : 'dry-run'}] ${rowKey} (${blobPath}): ${capturedAt} -> ${recovered}`);

    if (!args.apply) {
      summary.updated += 1;
      return;
    }

    try {
      // Condition the write on the etag read at listing time: if the row
      // was edited (e.g. a manual correction) after we listed it but
      // before this write lands, the update is rejected instead of
      // silently clobbering that newer edit.
      await tableClient.updateEntity(
        { partitionKey: entity.partitionKey, rowKey, capturedAt: recovered },
        'Merge',
        { etag },
      );
      summary.updated += 1;
    } catch (error) {
      summary.errors += 1;
      console.error(`[error] Failed to update ${rowKey}: ${error && error.message ? error.message : error}`);
    }
  });

  console.log('\nSummary:');
  console.log(`  Scanned:              ${summary.scanned}`);
  console.log(`  Videos skipped:       ${summary.videosSkipped}`);
  console.log(`  No EXIF date found:   ${summary.noExifDate}`);
  console.log(`  Already correct:      ${summary.alreadyCorrect}`);
  console.log(`  Needs manual review:  ${summary.needsReview}`);
  console.log(`  ${args.apply ? 'Updated' : 'Would update'}:          ${summary.updated}`);
  console.log(`  Errors:               ${summary.errors}`);
  if (!args.apply && summary.updated > 0) {
    console.log('\nRe-run with --apply to write these corrected dates.');
  }
  if (summary.errors > 0) {
    // Make a partially-failed run impossible to mistake for a clean one.
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error('Fatal error:', error);
  process.exitCode = 1;
});
