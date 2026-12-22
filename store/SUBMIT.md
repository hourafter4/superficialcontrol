# Submitting to the Chrome Web Store

What the owner has to do, in order. Everything to paste is in [`listing.md`](listing.md) and [`review.md`](review.md). The images are in [`images/`](images/).

## Before the first submission

1. **Check the short description.** The store shows the manifest's `description` as the summary. To change it, edit `extension/manifest.json` before packaging.
2. **Build the package.**

   ```sh
   npm run package
   ```

   This writes `dist/superficial-control-<version>.zip`. It is `extension/` without the manifest's `key` (the store assigns its own ID) and without dotfiles such as `.DS_Store`.
3. **Re-render the images** if the UI changed since they were made: `node store/images/render.mjs`. It needs the network for the Wikipedia pages. Look at every image before uploading.

## 1. Register a developer account

1. Go to the [Chrome Web Store developer dashboard](https://chrome.google.com/webstore/devconsole) and sign in with the Google account that should own the item. 2-step verification must be on.
2. Accept the developer agreement and pay the **one-time $5 registration fee**.
3. In **Account**, set the publisher name (LYSIU), and verify the contact email.
4. Answer the **trader declaration** (EU Digital Services Act). LYSIU UAB is a company, so this is most likely "trader", which shows the business address, email and phone on the listing.

## 2. Create the item

1. Click **New item** and upload `dist/superficial-control-<version>.zip`.
2. The dashboard now shows the item's **ID** (32 letters a–p, also in the dashboard URL).
3. Put that ID in `bridge/install.js`:

   ```js
   const STORE_ID = '<the item ID>';
   ```

   Commit and push it. From then on `npm run setup` lets both the store build and Load unpacked builds reach the bridge. Until that commit is out, store users can run `SC_EXTENSION_ID=<the item ID> npm run setup`, or `node bridge/install.js --extension-id <the item ID>`.

## 3. Fill in the tabs

- **Store listing.** Description, category (Productivity › Developer Tools) and language (English) from `listing.md`. Upload:
  - store icon: `extension/icon128.png`;
  - screenshots, in order: `images/screenshot-1-…` to `images/screenshot-5-…` (1280×800);
  - small promo tile: `images/promo-small-440x280.png`;
  - marquee promo tile: `images/marquee-1400x560.png`.
  Homepage and support links are in `listing.md`.
- **Privacy practices.** Single purpose, a justification for each permission, the remote-code answer (No), the data-usage ticks and the three certifications, all from `review.md`. Privacy policy URL:

  ```
  https://github.com/hourafter4/superficialcontrol/blob/main/PRIVACY.md
  ```

  `PRIVACY.md` must be pushed to `main` before you submit, or the link is dead for the reviewer.
- **Test instructions.** From the end of `review.md`, with a low-limit API key you can revoke after the review.
- **Distribution.** Free, public (or **Unlisted** for a quiet first release), all regions.

## 4. Submit

Click **Submit for review**. You can choose to publish automatically when it passes, or to publish by hand later.

Expect a long review. The `debugger` permission and access to all sites (`<all_urls>`) both put an item into in-depth manual review, so plan on days to a few weeks rather than hours. If the reviewer asks questions, answer from `review.md`; the code is public and the README explains the design.

## Publishing updates

**0.4.1: the store first, then npm.** With an older extension the bridge still works, but nobody is asked where agents should work, and a separate browser (`SC_BROWSER=agent`) starts with a window, which takes the focus for a second or two, and its welcome page is the everyday one.

1. Bump `version` in `extension/manifest.json` (the store rejects a package whose version is not higher than the last one). Keep `package.json` in step.
2. `npm run package`.
3. In the dashboard: the item → **Package** → **Upload new package** → choose the new zip.
4. If permissions changed, update the justifications (and `review.md`). A new permission may make Chrome disable the extension for existing users until they accept it.
5. **Submit for review.** Updates are reviewed too, usually faster than the first submission.

### Optional: upload from the command line

The Chrome Web Store API can upload and publish without the dashboard. The [`chrome-webstore-upload-cli`](https://github.com/fregante/chrome-webstore-upload-cli) tool wraps it:

```sh
npx chrome-webstore-upload-cli upload --source dist/superficial-control-<version>.zip --auto-publish
```

It reads the extension ID and Google API credentials from environment variables. Its README explains how to create them in Google Cloud. Keep the credentials out of the repository (for example in a GitHub Actions secret).

## Open owner decisions

Still to settle before pressing Submit:

- [ ] Trader declaration and the public contact email (and phone) that the store will show.
- [ ] Reviewer test key and model for the **Test instructions** (low limit, revocable).
- [x] Confirm the screenshots in `images/` match the current UI (Agents dashboard, Ask view, permission prompt) and re-render if not.
- [x] Paste the store item ID into `STORE_ID` in `bridge/install.js`, then commit and push.
- [ ] Push `PRIVACY.md` to `main` so the privacy policy link works.
- [ ] Data usage ticks that are the owner's call in `review.md` (authentication information, personally identifiable information, personal communications).
