# magic-sandbox

A powerful library for creating HTML sandboxes that support multiple dynamic files without network requests.

[![npm version](https://img.shields.io/npm/v/magic-sandbox.svg)](https://www.npmjs.com/package/magic-sandbox)

## Development, API, and embedding caveats

This is an HTML sandbox **library**, not a hosted VizHub service. The public entry point is [`src/index.ts`](src/index.ts); request interception and URL handling live in [`src/generateInterceptorScript.ts`](src/generateInterceptorScript.ts) and [`src/fixProtocollessUrls.ts`](src/fixProtocollessUrls.ts).

```bash
npm ci
npm run typecheck
npm test
npm run build
```

These commands are defined in [`package.json`](package.json) and do not deploy anything. Embedding generated HTML from untrusted authors requires an independent review of iframe origin, sandbox permissions, resource loading, and Content Security Policy. A library's ability to intercept resource requests is **not** proof that arbitrary code execution is isolated from the embedding application. Verify these boundaries in the consuming product.

## Overview

The magic-sandbox library allows you to combine multiple HTML, CSS, JavaScript, and data files into a single HTML document that works in any modern browser. It intelligently intercepts network requests to provide a seamless experience for code demonstrations, educational tools, and interactive editors.

Originally extracted from the [Blockbuilder Project](https://github.com/enjalot/blockbuilder) created by Ian Johnson and described in the Medium post [Architecting a Sandbox](https://medium.com/@enjalot/architecting-a-sandbox-97b211937911#.1hz02h1bx).

## Features

- **File Bundling**: Combines multiple files into a single HTML document
- **Request Interception**: Intercepts XMLHttpRequest and fetch calls to load files without network requests
- **Automatic Processing**: Inlines JavaScript and CSS files referenced in HTML
- **Protocol Fix**: Converts protocol-less (//example.com) and http:// asset URLs in `<link href>`, `<script src>`, and `<img src>` to HTTPS
- **Multiple File Types**: Supports HTML, CSS, JavaScript, XML, CSV, and other file formats
- **ProxyRoute API**: Forward matching file requests to the parent window via postMessage for runtime dataset resolution
- **Binary and Media Assets**: Proxied routes can deliver binary bodies (audio, images, and other bytes) and resolve audio/video sources; see [Binary and media assets](#binary-and-media-assets)

## Installation

```bash
npm install magic-sandbox
```

## Basic Usage

```typescript
import { magicSandbox, FileCollection } from "magic-sandbox";

// Define your files collection
const files: FileCollection = {
  "index.html": `<!DOCTYPE html>
<html>
  <head>
    <link rel="stylesheet" href="styles.css">
  </head>
  <body>
    <h1>Hello, World!</h1>
    <script src="script.js"></script>
  </body>
</html>`,
  "styles.css": "h1 { color: blue; }",
  "script.js": 'console.log("Hello from JavaScript!");',
  "data.json": '{ "message": "This is data that can be fetched" }',
};

// Generate the HTML
const html = magicSandbox(files);

// Use in an iframe
document.getElementById("sandbox").setAttribute("srcdoc", html);
```

`FileCollection` is re-exported from `magic-sandbox` for convenience. It is defined by [`@vizhub/viz-types`](https://www.npmjs.com/package/@vizhub/viz-types), a runtime dependency of this package.

## How It Works

magic-sandbox works by:

1. Starting with your `index.html` file as a template
2. Inlining referenced JavaScript and CSS files when possible
3. Injecting a script that intercepts XMLHttpRequest and fetch calls
4. Encoding the contents of other files for access by the interceptor
5. Fixing protocol-less URLs to use HTTPS

The result is a single HTML document that can reference and load multiple files without making any network requests.

## Behavior Notes

- **Only `index.html` is the template.** Other `.html` files in the collection are not served. Reference them from `index.html` only if you inline their content yourself.
- **Empty files are skipped.** A file whose content is the empty string is neither inlined nor made available to fetch/XHR.
- **Unmatched requests use the network.** A `fetch` or XHR for a path that is neither bundled nor matched by a proxy route is passed through to the browser's real network stack. The sandbox does not block it; the embedder's CSP and iframe sandbox must do that.
- **Missing `index.html`.** If the collection has no `index.html`, the template is treated as empty and the output is an empty document with the interceptor script.
- **Path normalisation.** Only a leading `./` is stripped before matching. Patterns and request paths are compared literally, so `"data.csv"` does not match `"/data.csv"`. Use the same form the sandbox code uses.

## Advanced Example: Interactive Code Editor

```typescript
import { magicSandbox, FileCollection } from "magic-sandbox";

// When files are updated in your editor
function updatePreview(files: FileCollection) {
  const iframe = document.getElementById("preview");
  const html = magicSandbox(files);
  iframe.setAttribute("srcdoc", html);
}

// Example editor setup
const editor = setupCodeEditor(); // Your editor initialization
editor.onChange((files: FileCollection) => {
  updatePreview(files);
});
```

## ProxyRoute API

magic-sandbox supports **proxy routes** — a mechanism to forward file requests from the sandboxed iframe to the parent window via `postMessage` instead of serving inlined content. This is useful for resolving files at runtime that were not included in the sandbox bundle, such as project-level datasets.

### Interface

```typescript
interface ProxyRoute {
  /** File path patterns that should be proxied (e.g., "/data/*", "data.csv") */
  paths: string[];
  /** Opt-in audio/video source resolution for matching virtual paths. */
  media?: boolean;
}
```

### Usage

Pass `proxyRoutes` in the `options` argument when calling `magicSandbox`:

```typescript
import { magicSandbox, FileCollection, ProxyRoute } from "magic-sandbox";

const routes: ProxyRoute[] = [
  { paths: ["/data/*", "*.csv"] },
  { paths: ["large-dataset.json"] },
];

const files: FileCollection = {
  "index.html": `<html><body><script>fetch('/data/sales.csv').then(r => r.text()).then(console.log)</script></body></html>`,
};

const html = magicSandbox(files, { proxyRoutes: routes });
```

The `options` argument also accepts `proxyTimeoutMs` (default `30000`), the number of milliseconds to wait for the parent to respond before the request fails with a `504` status.

### Pattern Matching

Each path in `paths` supports three matching modes:

| Pattern      | Matches                                                                       |
| ------------ | ----------------------------------------------------------------------------- |
| `"data.csv"` | Exact path `data.csv` (a leading `./` is ignored; `/data.csv` does not match) |
| `"/data/*"`  | Any path under `/data/` (e.g., `/data/sales.csv`, `/data/items.json`)         |
| `"*.csv"`    | Any path ending with `.csv`                                                   |

Matching is literal string comparison. Write patterns in the same form the sandboxed code uses to request them.

### Runtime Route Injection

You can also set proxy routes at runtime from inside the sandbox by assigning `window.__magicSandboxProxyRoutes` before any requests are made:

```html
<script>
  window.__magicSandboxProxyRoutes = [{ paths: ["/data/*"] }];
</script>
```

### postMessage Protocol

When a request matches a proxy route, the sandbox sends a `postMessage` to the parent window and awaits a response. The protocol is as follows:

**Sandbox → Parent (`window.parent.postMessage`):**

```typescript
interface ProxyRequest {
  type: "proxyRequest";
  requestId: string; // Unique ID to correlate the response
  path: string; // The normalised file path being requested
  method: "GET"; // Only GET requests are proxied
}
```

Non-GET requests to a proxied path are answered in the sandbox with a `405` status and are not sent to the parent.

**Parent → Sandbox (`message` event listener):**

The parent must respond with a message of this shape:

```typescript
interface ProxyResponse {
  type: "proxyResponse";
  requestId: string; // Echoes the original requestId
  content?: string; // Legacy UTF-8 text contents (on success)
  bytes?: ArrayBuffer; // Binary contents, mutually exclusive with content
  mimeType?: string; // MIME type, e.g. audio/mpeg
  status?: number; // Optional HTTP status (200–599); defaults to 200, or 404 when error is set
  error?: string; // Error message (on failure)
}
```

A response with `error` set, or a `status` outside 2xx, makes the sandboxed `fetch`/XHR call fail with `ok: false`. If the parent does not respond within `proxyTimeoutMs`, the request fails with a `504` status. A success response with an invalid or ambiguous body (for example, both `content` and `bytes`) fails with `502`.

### Parent Window Integration Example

```typescript
// In the parent window (hosting the sandbox iframe)
const iframe = document.getElementById("sandbox") as HTMLIFrameElement;

// Listen for proxy requests from the sandbox
window.addEventListener("message", (event) => {
  // Only answer requests from this specific iframe. Sandboxed iframes have
  // an opaque origin, so event.origin is "null"; check event.source instead.
  if (event.source !== iframe.contentWindow) return;
  if (event.data?.type !== "proxyRequest") return;

  const { requestId, path } = event.data;

  // Resolve the file — e.g., look it up from your own file store
  resolveFileContents(path)
    .then((content) => {
      iframe.contentWindow?.postMessage(
        { type: "proxyResponse", requestId, content },
        "*",
      );
    })
    .catch((error) => {
      iframe.contentWindow?.postMessage(
        { type: "proxyResponse", requestId, error: error.message },
        "*",
      );
    });
});
```

`postMessage` cannot target an opaque origin, so `"*"` is used here. The message is still delivered only to the frame's current document because `iframe.contentWindow` is the target, and the `event.source` check ensures only that frame's requests are answered. Do not send sensitive data to a frame whose content you have not sandboxed.

## Binary and media assets

The proxy protocol accepts either legacy text in `content` or a structured-cloned `ArrayBuffer` in `bytes`. Send one body representation, not both. A zero-length buffer is valid. Supply `mimeType` (e.g. `audio/mpeg`); unknown binary MIME types default to `application/octet-stream`. The proxy remains GET-only.

**Behavior changes:** Proxy `arrayBuffer()` now returns UTF-8 bytes for legacy text, rather than UTF-16 code units. `text()` and `json()` keep their existing text semantics.

**Supported:** `fetch` and XHR for proxied paths support `arraybuffer`, `blob`, `json`, and text response types.

**Not supported:** streaming, HTTP `Range`, progress events, synchronous proxy XHR, and transport cancellation. This is not a full native Fetch/XHR implementation.

### Configuring a media route

```ts
const html = magicSandbox(files, {
  proxyRoutes: [{ paths: ["/assets/*"], media: true }],
});
```

### Host-side authorization

In the host, validate both the registered iframe window and its expected origin before responding, then authorize the asset path for that specific sandbox. The host, not this library, enforces asset ownership and visibility.

```ts
const frame = document.querySelector("iframe")!;
window.addEventListener("message", async (event) => {
  // This example assumes an opaque-origin iframe (sandbox="allow-scripts").
  if (event.source !== frame.contentWindow || event.origin !== "null") return;
  if (event.data?.type !== "proxyRequest" || event.data.method !== "GET")
    return;
  const { path, requestId } = event.data;
  // Application-specific: validate path and access, return the authorized file.
  try {
    const file = await getAuthorizedAssetForFrame(path);
    const bytes = await file.arrayBuffer();
    frame.contentWindow?.postMessage(
      { type: "proxyResponse", requestId, bytes, mimeType: file.type },
      "*",
      [bytes],
    );
  } catch {
    frame.contentWindow?.postMessage(
      {
        type: "proxyResponse",
        requestId,
        status: 404,
        error: "Asset unavailable",
      },
      "*",
    );
  }
});
```

### Fetch and Web Audio in the sandbox

Ordinary Fetch and Web Audio work on proxied paths:

```js
const response = await fetch("/assets/audio/letter-a.mp3");
if (!response.ok) throw new Error("Asset unavailable");
const buffer = await response.arrayBuffer();
const context = new AudioContext();
const decoded = await context.decodeAudioData(buffer);
```

### Audio and video

For media-enabled routes, matching `src` values are resolved to Blob URLs in these cases:

- literal `src` attributes in the initial HTML, including `<source>` children
- dynamic `.src` assignments
- `setAttribute("src", ...)`
- `new Audio(path)`

```html
<audio controls preload="metadata" src="/assets/audio/letter-a.mp3"></audio>
<audio controls>
  <source src="/assets/audio/letter-a.mp3" type="audio/mpeg" />
</audio>
```

```js
const audio = new Audio("/assets/audio/letter-a.mp3");
button.onclick = () => audio.play();
```

For routes injected at runtime, or markup created with `innerHTML`, use `data-magic-sandbox-src` rather than a literal `src`. This prevents an early native network request.

Notes:

- Static rewriting covers ordinary literal HTML media attributes. It is not a general HTML parser.
- Media loading is asynchronous. Preload before a user gesture to avoid browser autoplay restrictions.
- Playback codecs are browser-dependent.
- Only audio/video MIME types (and `application/ogg`) are accepted as automatic media sources.
- Unmatched and external URLs keep native behavior.
- Object URLs managed by the media interceptor are revoked on source replacement, source removal, or page teardown. Detached audio elements can still play.
- The whole asset is buffered in the iframe. Use bounded assets, not large streaming media.
- The embedder should limit file sizes and permit the appropriate `blob:` media sources in its CSP.

### Other asset types

For other asset types, use the explicit helper to resolve a matching proxy path to a caller-owned Blob URL, then revoke it when no longer needed:

```js
const url = await window.__magicSandboxResolveAssetURL("/assets/image.png");
image.src = url;
// When the image is no longer needed:
URL.revokeObjectURL(url);
```

### Not provided

- CSS `url()` rewriting and arbitrary resource interception
- HTTP `Range` streaming
- Binary local file bundling
- VizHub project upload and storage

These belong to the host application or to later integration work.

## Use Cases

- **Code Editors**: Create live-preview code editors like CodePen or JSFiddle
- **Educational Platforms**: Build interactive coding exercises for students
- **Demos & Examples**: Showcase code examples with multiple files
- **Documentation**: Provide runnable code samples in documentation
- **Runtime Dataset Resolution**: Proxy large or dynamically-generated datasets from the parent application to the sandboxed viz

## Browser Compatibility

Works in all modern browsers that support:

- iframes with the srcdoc attribute
- Fetch API
- XMLHttpRequest
- ES6 features
- postMessage API

## Changelog

### Unreleased

- Added binary proxy bodies (`bytes`, `mimeType`) and XHR response types `arraybuffer`, `blob`, and `json` for proxied requests.
- Added opt-in audio/video media routes (`media: true`) and the `window.__magicSandboxResolveAssetURL` helper.
- Changed: proxy `arrayBuffer()` returns UTF-8 bytes for legacy text instead of UTF-16 code units.
- Re-exported the `FileCollection` type from the package entry point.

## Contributing

Contributions are welcome! Please feel free to submit a Pull Request.

## License

MIT
