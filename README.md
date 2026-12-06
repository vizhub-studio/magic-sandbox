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

## How It Works

magic-sandbox works by:

1. Starting with your `index.html` file as a template
2. Inlining referenced JavaScript and CSS files when possible
3. Injecting a script that intercepts XMLHttpRequest and fetch calls
4. Encoding the contents of other files for access by the interceptor
5. Fixing protocol-less URLs to use HTTPS

The result is a single HTML document that can reference and load multiple files without making any network requests.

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

| Pattern      | Matches                                                               |
| ------------ | --------------------------------------------------------------------- |
| `"data.csv"` | Exact filename `data.csv`                                             |
| `"/data/*"`  | Any path under `/data/` (e.g., `/data/sales.csv`, `/data/items.json`) |
| `"*.csv"`    | Any file ending with `.csv`                                           |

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

A response with `error` set, or a `status` outside 2xx, makes the sandboxed `fetch`/XHR call fail with `ok: false`. If the parent does not respond within `proxyTimeoutMs`, the request fails with a `504` status.

### Parent Window Integration Example

```typescript
// In the parent window (hosting the sandbox iframe)
const iframe = document.getElementById("sandbox");

// Listen for proxy requests from the sandbox
window.addEventListener("message", (event) => {
  if (event.data.type === "proxyRequest") {
    const { requestId, path } = event.data;

    // Resolve the file — e.g., look it up from your own file store
    resolveFileContents(path)
      .then((content) => {
        iframe.contentWindow.postMessage(
          { type: "proxyResponse", requestId, content },
          "*",
        );
      })
      .catch((error) => {
        iframe.contentWindow.postMessage(
          { type: "proxyResponse", requestId, error: error.message },
          "*",
        );
      });
  }
});
```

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

## Contributing

Contributions are welcome! Please feel free to submit a Pull Request.

## License

MIT


## Shared binary and media assets

The proxy protocol accepts either legacy text in `content` or an exact
structured-cloned `ArrayBuffer` in `bytes`. Send one body representation, not
both. A zero-length buffer is valid. Supply `mimeType` (e.g. `audio/mpeg`);
unknown binary MIME defaults to `application/octet-stream`. Invalid or
ambiguous success bodies fail with 502. The proxy remains GET-only.
Proxy `arrayBuffer()` now returns UTF-8 bytes for legacy text, rather than
UTF-16 code units; `text()` and `json()` preserve their existing text semantics.
XHR supports `arraybuffer`, `blob`, `json` and text response types for
proxied requests. This is not a full native Fetch/XHR implementation: streaming,
Range, progress, synchronous proxy XHR and transport cancellation are not supported.

Configure a media route:

```ts
const html = magicSandbox(files, {
  proxyRoutes: [{ paths: ["/assets/*"], media: true }],
});
```

In the host, validate both the registered iframe window and its expected origin
before responding, then authorize the asset path for that specific sandbox.
The host, not this library, enforces asset ownership and visibility.

```ts
const frame = document.querySelector("iframe")!;
window.addEventListener("message", async (event) => {
  // This example assumes an opaque-origin iframe (sandbox="allow-scripts").
  if (event.source !== frame.contentWindow || event.origin !== "null") return;
  if (event.data?.type !== "proxyRequest" || event.data.method !== "GET") return;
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
      { type: "proxyResponse", requestId, status: 404, error: "Asset unavailable" },
      "*",
    );
  }
});
```

In the sandbox, ordinary Fetch and Web Audio work:

```js
const response = await fetch("/assets/audio/letter-a.mp3");
if (!response.ok) throw new Error("Asset unavailable");
const buffer = await response.arrayBuffer();
const context = new AudioContext();
const decoded = await context.decodeAudioData(buffer);
```

For audio/video, media-enabled routes resolve matching literal `src`
attributes in initial HTML, dynamic `.src` assignments,
`setAttribute("src", ...)`, and `new Audio(path)` to Blob URLs:

```html
<audio controls preload="metadata" src="/assets/audio/letter-a.mp3"></audio>
<audio controls><source src="/assets/audio/letter-a.mp3" type="audio/mpeg"></audio>
```

```js
const audio = new Audio("/assets/audio/letter-a.mp3");
button.onclick = () => audio.play();
```

For routes injected at runtime, or markup created with `innerHTML`, use
`data-magic-sandbox-src` rather than a literal `src` to prevent an early native
network request. Static rewriting is for ordinary literal HTML media attributes,
not a general HTML parser. Media loading is asynchronous; preload before a
user gesture to avoid browser autoplay restrictions. Playback codecs are
browser-dependent. Only audio/video MIME types (and application/ogg) are accepted
for automatic media sources. Unmatched and external URLs retain native behavior.
Object URLs managed by the media interceptor are revoked on source replacement,
source removal, or page teardown; detached audio elements can still play.
The whole asset is buffered in the iframe; use bounded assets, not large streaming
media. The embedder should limit file sizes and permit the appropriate
`blob:` media sources in its CSP.

For other asset types, use the explicit helper to resolve a matching proxy path
to a caller-owned Blob URL, then revoke it when no longer needed:

```js
const url = await window.__magicSandboxResolveAssetURL("/assets/image.png");
image.src = url;
// When the image is no longer needed:
URL.revokeObjectURL(url);
```

CSS URL rewriting, arbitrary resource interception, HTTP range streaming,
binary local file bundling, and VizHub project upload/storage are not provided
by this PR. They belong to subsequent integration work.
