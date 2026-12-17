import { app, HttpRequest, HttpResponseInit, InvocationContext } from '@azure/functions';
import { getMediaTable, mediaPartitionKey, type MediaEntity } from '../mediaTable';

// Default/maximum page size returned when the caller doesn't pass a
// smaller `?limit=`. There is deliberately no separate, lower "default"
// below this: an earlier version of this endpoint defaulted to returning
// only the 100 newest-*uploaded* rows, which meant older uploads silently
// vanished from the whole site (map pins, photo grid, sidebar tile) once
// total uploads passed 100 - exactly the "map only shows a few of the
// hundreds of photos" bug.
const DEFAULT_LIMIT = 5000;

// Absolute sanity ceiling on how many rows we'll ever pull from the
// partition into memory to sort - not a "default page size" (that's
// DEFAULT_LIMIT above). The scan below always reads the *entire*
// partition up to this ceiling before sorting/filtering/paginating, so a
// `before` cursor's `hasMore` reflects the true remaining archive instead
// of silently stopping at some fixed window partway through. Set far
// above any realistic archive size (a single trip's uploads are
// "hundreds", not tens of thousands) specifically so normal pagination
// never interacts with it; it only exists to bound a genuinely runaway
// partition.
const MAX_SCAN = 20000;

export interface MediaPost {
  id: string;
  mediaType: MediaEntity['mediaType'];
  blobUrl: string;
  thumbUrl?: string;
  displayUrl?: string;
  lat?: number;
  lon?: number;
  capturedAt: string;
  uploadedAt: string;
}

/**
 * Numeric compare of two posts by `capturedAt` (newest first), with `id`
 * as a deterministic tie-breaker when timestamps are equal. Matches
 * `compareCapturedAtDesc` in `useMediaPosts.ts` exactly - both the sort
 * order returned here and the pagination cursor below depend on this tie-
 * break being identical client- and server-side; otherwise a page
 * boundary that lands between two posts sharing a `capturedAt` could skip
 * or duplicate one of them (whichever side disagreed on which one comes
 * first).
 */
function compareCapturedAtDesc(aCapturedAt: string, aId: string, bCapturedAt: string, bId: string): number {
  const at = new Date(aCapturedAt).getTime();
  const bt = new Date(bCapturedAt).getTime();
  if (at !== bt) return bt - at;
  return aId < bId ? 1 : aId > bId ? -1 : 0;
}

/**
 * Returns the media posts (photos/videos) for the public site's live
 * stream and map pins. Public/anonymous like `positions.ts` - this is
 * meant to be read by every site visitor. Only reads Table Storage
 * metadata; blob bytes are served directly from Blob Storage via
 * `blobUrl`, never through this Function.
 *
 * Supports cursor pagination via `?before=<ISO capturedAt>&beforeId=<id>`
 * so callers (see MediaLightbox.tsx's `enablePagination`) can page
 * through an arbitrarily large archive of older posts without ever
 * fetching more than one page's worth of (small, metadata-only) JSON at a
 * time. Omit both for the first/newest page. The cursor is the
 * *composite* (capturedAt, id) of the last post the caller already has -
 * capturedAt alone isn't unique enough: if a page boundary lands between
 * two posts sharing the same capturedAt, a timestamp-only cursor would
 * either skip or re-return whichever one sorts second.
 */
export async function media(request: HttpRequest, context: InvocationContext): Promise<HttpResponseInit> {
  const limitRaw = Number(request.query.get('limit'));
  const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(limitRaw, DEFAULT_LIMIT) : DEFAULT_LIMIT;

  // Cursor for "load older posts" pagination (see MediaLightbox.tsx) - the
  // (capturedAt, id) of the last post the caller already has, so we only
  // return posts that sort strictly after it. Absent on the first page.
  const beforeRaw = request.query.get('before');
  const beforeId = request.query.get('beforeId');
  const beforeMs = beforeRaw ? new Date(beforeRaw).getTime() : NaN;
  const before = Number.isFinite(beforeMs) && beforeId ? { capturedAt: beforeRaw as string, id: beforeId } : undefined;

  try {
    const table = await getMediaTable();
    // RowKeys are generated with an inverted-timestamp prefix (see
    // generateMediaRowKey in mediaTable.ts), so Table Storage returns them
    // *upload*-time-newest-first within the partition - but that's not
    // necessarily the same order as `capturedAt` (e.g. someone uploads an
    // older photo later), and posts should read back in the order they
    // were taken, not the order they were uploaded. So we list the whole
    // partition (still cheap - a single trip's partition, bounded by
    // MAX_SCAN) and sort by capturedAt ourselves instead of relying on
    // RowKey order + stopping early.
    const entities = table.listEntities<MediaEntity>({
      queryOptions: { filter: `PartitionKey eq '${mediaPartitionKey()}'` },
    });

    const posts: MediaPost[] = [];
    for await (const entity of entities) {
      posts.push({
        id: entity.rowKey,
        mediaType: entity.mediaType,
        blobUrl: entity.blobUrl,
        thumbUrl: entity.thumbUrl,
        displayUrl: entity.displayUrl,
        lat: entity.lat,
        lon: entity.lon,
        capturedAt: entity.capturedAt,
        uploadedAt: entity.uploadedAt,
      });
      // Only a sanity backstop (see MAX_SCAN) - normal archives never
      // approach this, so pagination never silently truncates the scan
      // partway through like a response-sized cap would.
      if (posts.length >= MAX_SCAN) break;
    }

    // capturedAt is self-reported/client-clock (see mediaComplete.ts) but
    // always falls back to a valid uploadedAt server timestamp when
    // missing/unparseable, so this sort is always well-defined.
    posts.sort((a, b) => compareCapturedAtDesc(a.capturedAt, a.id, b.capturedAt, b.id));

    // Apply the pagination cursor *after* sorting the full set, so paging
    // deep into an archive of "hundreds" of photos still reads back in
    // true capture-date order, not just upload order. Composite compare
    // (not just capturedAt) so a page boundary between two posts sharing
    // a capturedAt can't skip or duplicate either of them.
    const windowed = before
      ? posts.filter((p) => compareCapturedAtDesc(before.capturedAt, before.id, p.capturedAt, p.id) < 0)
      : posts;

    return {
      status: 200,
      jsonBody: { posts: windowed.slice(0, limit), hasMore: windowed.length > limit },
      headers: { 'Cache-Control': 'no-store' },
    };
  } catch (error) {
    context.error('Failed to read media posts', error);
    return { status: 500, body: 'Failed to read media posts' };
  }
}

app.http('media', {
  methods: ['GET'],
  authLevel: 'anonymous',
  route: 'media',
  handler: media,
});
