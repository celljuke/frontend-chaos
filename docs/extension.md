# Chrome extension

Open chrome://extensions, enable Developer mode and choose **Load unpacked**. Select the built directory `dist/apps/extension` in a checkout or `node_modules/frontend-chaos/dist/apps/extension` in your app. The [TypeScript source](../apps/extension) needs a build first. No store install or persistent host permissions are needed.

1. Open the local playground. Click the extension, enter /search and choose **Hold responses**.
2. Run the race in the page. Reopen the popup after the requests complete and click **Refresh**. Release #2, then #1, or choose **Release newest first**.
3. Select **Release & stop**. Try a CSS selector such as h1 with the names profile, then **Scan**. Reload to undo DOM changes.

This manual panel wraps subsequent matching fetch GETs on loopback tabs. The backend still receives these requests. It cannot intercept XHR, cached fetch references or workers. Reverse release uses a short delay for inspection. Use the runner for deterministic barriers.
