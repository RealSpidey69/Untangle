# Phase 4: capture and portability

## Browser extension

The Manifest V3 extension in `extension/` supports Chromium browsers. It requests **activeTab** and **storage**, with no history, bookmarks, broad host permissions, background page access, or content scripts. It reads the active page's URL and title only when you invoke its popup. It does not capture screenshots automatically.

For development:

1. Open your browser's Extensions page and enable Developer mode.
2. Choose **Load unpacked** and select this repository's `extension` directory.
3. Open a web page and click the Untangle extension.
4. Enter your Untangle app URL once: HTTPS for hosted apps, or HTTP localhost for development.
5. Edit the title, tags or note and choose **Review in Untangle**.
6. In the opened app, choose **Save captured link**. Existing links are flagged, with an explicit **Save another copy** option.

The extension remembers only the app URL. It transfers the captured data in a URL fragment, which is not sent as part of the HTTP request. The app keeps a pending capture in session storage until saved or discarded. The capture remains visible to local browser history/extensions with access to that tab; it is not an encrypted transport container. No Supabase credentials are stored in the extension. The user chooses the destination app; it receives the captured content.

`npm run build` also packages `dist/untangle-extension.zip`. Alternatively run `npm run package:extension`. Unzip before using Load unpacked. This is a development distribution, not a Chrome Web Store publication or signed release. The popup integration test runs the unpacked extension with real extension APIs in Playwright's full Chromium build.

## Import browser bookmarks

Export bookmarks as HTML from your browser, then open **Capture & import → Import browser HTML**. Review the entries and selection before merging:

- New URLs are selected by default. Duplicates against this board or earlier entries in the file are not selected.
- You may explicitly include duplicates. The import adds cards; it never replaces an existing card's notes.
- Duplicate comparison normalizes URL syntax and removes `utm_*`, `fbclid` and `gclid` parameters, preserving meaningful parameters and fragments. Saved URLs remain intact.
- Folder paths become trails; HTML bookmark descriptions become personal notes.
- Unsupported schemes are skipped and counted. Titles, folder names or notes exceeding field limits are shortened and counted before confirmation.
- HTML is parsed into a data tree without executing scripts or loading embedded resources.

Files are limited to 10 MB and 3,000 valid links. The merged board must still fit the card/trail limits; an over-limit selection is rejected without applying a partial merge. Import review is paginated in batches of 50 entries.

## Optional private previews

After a card has saved to cloud, open its editor and choose **Upload image preview**. Supported formats are PNG, JPEG and WebP, up to 2 MiB and 4096 × 4096 pixels. The browser decodes the selected image before sending it. Files go directly to a private Supabase Storage bucket; preview URLs are short-lived signed URLs, refreshed while the app is open. They are never written into graph JSON backups.

Each personal workspace has **25 reserved slots**, at most **50 MiB** of registered image content. A reservation consumes a full slot regardless of file size. Per-file limits and MIME types are also configured on the Storage bucket. Server RPCs check ownership and quotas. Object insertion is serialized with reservation deletion to prevent a canceled upload from releasing quota before the object exists.

Deleting a card preserves its preview for undo/restore and continues charging its slot. **Capture & import → Private image previews** lists these as unattached. Remove a file there to release its slot; this is permanent and graph undo cannot restore the file. Failed uploads attempt cleanup; any reservation that cannot be cleaned remains visible and charged until removed. Remove an existing preview before replacing it.

This phase supports explicit image uploads, including screenshots saved by the user. It does not automatically capture arbitrary websites or store full-page archives. Local-only canvases do not store preview images.

## Portable ZIP and graph JSON

**Export portable ZIP** includes the canonical version-2 board, a version-1 portable manifest and ready preview files attached to current cards. It excludes unattached/pending uploads, authentication data, signed URLs and fetched page metadata. Export fails rather than silently omitting a ready image when Storage cannot be reached. Original source URLs, notes, tags, status, trails, edges, views and layouts are retained.

**Import portable ZIP** validates the manifest, graph, item references, image formats and archive size before changing the board. It asks before replacement. Card and edge IDs are remapped to avoid attaching existing cloud images to unrelated imported cards. Archives with images require sign-in and enough free image slots. Existing images are retained as unattached previews, so remove unused files first if quota is tight.

The graph saves first, followed by image uploads. This crosses database and object-storage services and is not one transaction. The UI reports partial image failures and offers retry; keep the original ZIP until all images are restored. Reloading closes an in-memory retry queue, but the original ZIP still contains every image. The graph itself remains usable even if images fail.

The existing JSON export is explicitly graph-only. If this canvas has previews, it asks you to confirm excluding image files. Version 1 and 2 graph backups are still accepted. Portable archives are limited to 65 MB compressed/expanded, 27 files, a 10 MB graph and 25 images of 2 MiB each; file names are interpreted as archive entries, never filesystem paths.

## Cloud upgrade

Apply the storage migration and redeploy account deletion before enabling uploads in production:

```sh
npx supabase db push
npx supabase functions deploy delete-account
```

`202612090001_previews.sql` creates the private bucket, reservation table, quota RPCs and owner-only Storage policies. The deletion function removes objects under the verified account's prefix before deleting its Auth user; a cleanup failure stops account deletion so it can be retried. Keep the existing `APP_ORIGIN` setting. No new browser or worker secrets are needed.

For hosted verification, upload/download using two different accounts, confirm cross-account reads fail, exhaust and free preview slots, restore a portable ZIP, and delete a disposable account with images. SQL tests validate the policies and reservation rules in PostgreSQL; browser tests use a controlled Storage/API fixture. Real Supabase Storage's byte/MIME enforcement and hosted Edge Function behavior still require this deployment smoke test.

## Testing

```sh
npm run build
npm run lint
npm run test:server
npx playwright install chromium
npm test
npm run test:cloud
```

The extension test requires the full Playwright Chromium build (`channel: chromium`), not the headless shell or a system browser that disables unpacked extensions. Set `PLAYWRIGHT_EXTENSION_EXECUTABLE_PATH` only to a compatible full browser if overriding it. `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` continues to control the ordinary app tests.
