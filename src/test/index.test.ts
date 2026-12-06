import puppeteer, { Browser } from "puppeteer";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { magicSandbox } from "../index";
import { testInBrowser } from "./testInBrowser";
import { testInBrowserWithProxyParent } from "./testInBrowserWithProxyParent";
import {
  basicHTML,
  fetchProxy,
  fetchProxyRelative,
  fetchProxyBoth,
  xhrRelative,
  jsScriptTag,
  jsScriptTagTypeModule,
  styleTest,
  xmlTest,
  protocolTest,
  jsScriptTagWithDollarSigns,
  proxyRouteExactFetch,
  proxyRouteGlobFetch,
  proxyRouteSuffixFetch,
  proxyRouteNoMatchFallback,
  proxyRoute404Response,
  proxyRouteTimeout,
  proxyRouteRuntimeInjection,
  proxyRouteMultipleRoutes,
} from "./fixtures";

let browser: Browser;

beforeAll(async () => {
  browser = await puppeteer.launch({
    args: ["--no-sandbox", "--disable-setuid-sandbox"],
  });
});

afterAll(async () => {
  await browser.close();
});

describe("Magic Sandbox", () => {
  it("should generate srcdoc HTML", () => {
    const srcdoc = magicSandbox(basicHTML);
    expect(srcdoc).toContain("<!DOCTYPE html>");
    expect(srcdoc).toContain("<title>My HTML Document</title>");
    expect(srcdoc).toContain("Hello, World!");
  });

  it("basicHTML", async () => {
    await testInBrowser(browser, basicHTML, "Hello, World!");
  });

  it("jsScriptTag", async () => {
    await testInBrowser(browser, jsScriptTag, "Hello, JS!");
  });

  it("jsScriptTagWithDollarSigns", async () => {
    await testInBrowser(browser, jsScriptTagWithDollarSigns, "11 22");
  });

  it("jsScriptTagTypeModule", async () => {
    await testInBrowser(browser, jsScriptTagTypeModule, "Hello, ES Module!");
  });

  it("fetchProxy", async () => {
    await testInBrowser(browser, fetchProxy, "Hello, Fetch!");
  });

  it("fetchProxyRelative", async () => {
    await testInBrowser(browser, fetchProxyRelative, "Hello, Relative Fetch!");
  });

  it("fetchProxyBoth - both relative URL styles work", async () => {
    await testInBrowser(browser, fetchProxyBoth, "Hello, Both Work!");
  });

  it("xhrRelative - XMLHttpRequest with relative URL", async () => {
    await testInBrowser(browser, xhrRelative, "testRoot");
  });

  it("should handle CSS file loading", async () => {
    await testInBrowser(browser, styleTest, "rgb(255, 0, 0)");
  });

  it("should handle XML file loading", async () => {
    await testInBrowser(browser, xmlTest, "root");
  });

  it("should convert external asset URLs to https", () => {
    const srcdoc = magicSandbox(protocolTest);
    expect(srcdoc).toMatch(
      /href\s*=\s*(?:["'])?https:\/\/fonts\.googleapis\.com/i,
    );
    expect(srcdoc).toMatch(/src\s*=\s*(?:["'])?https:\/\/code\.jquery\.com/i);
    expect(srcdoc).toMatch(
      /src\s*=\s*(?:["'])?https:\/\/d3js\.org\/d3\.v3\.min\.js/i,
    );
    expect(srcdoc).toMatch(
      /src\s*=\s*(?:["'])?https:\/\/example\.com\/image\.png/i,
    );
    expect(srcdoc).toMatch(
      /href\s*=\s*(?:["'])?http:\/\/example\.com\/page(?:["'])?/i,
    );
  });
});

describe("ProxyRoute", () => {
  it("exact path match via fetch", async () => {
    await testInBrowserWithProxyParent(
      browser,
      proxyRouteExactFetch,
      [{ paths: ["data.csv"] }],
      { "data.csv": "Hello, Proxy Exact!" },
      "Hello, Proxy Exact!",
    );
  });

  it("glob path match via fetch", async () => {
    await testInBrowserWithProxyParent(
      browser,
      proxyRouteGlobFetch,
      [{ paths: ["/data/*"] }],
      { "/data/sales.csv": "Hello, Proxy Glob!" },
      "Hello, Proxy Glob!",
    );
  });

  it("suffix pattern match via fetch", async () => {
    await testInBrowserWithProxyParent(
      browser,
      proxyRouteSuffixFetch,
      [{ paths: ["*.csv"] }],
      { "report.csv": "Hello, Proxy Suffix!" },
      "Hello, Proxy Suffix!",
    );
  });

  it("no match falls through to inlined content", async () => {
    await testInBrowserWithProxyParent(
      browser,
      proxyRouteNoMatchFallback,
      [{ paths: ["/data/*"] }],
      { "/data/ignored.csv": "should not reach here" },
      "Hello, Local!",
    );
  });

  it("parent returns 404 error response", async () => {
    await testInBrowserWithProxyParent(
      browser,
      proxyRoute404Response,
      [{ paths: ["unknown.csv"] }],
      { "unknown.csv": null }, // null sentinel → parent sends error
      "404",
    );
  });

  it("parent timeout returns 504", async () => {
    // Use a short timeout (50ms) so the test completes quickly
    await testInBrowserWithProxyParent(
      browser,
      proxyRouteTimeout,
      [{ paths: ["never-responds.csv"] }],
      {}, // parent never responds for this path
      "504",
      50,
    );
  });

  it("runtime route injection via window.__magicSandboxProxyRoutes", async () => {
    // Pass empty proxyRoutes array so the helper omits the option key.
    // The fixture sets __magicSandboxProxyRoutes itself before the fetch.
    await testInBrowserWithProxyParent(
      browser,
      proxyRouteRuntimeInjection,
      [],
      { "data.csv": "Hello, Runtime!" },
      "Hello, Runtime!",
    );
  });

  it("multiple routes use first-match semantics", async () => {
    await testInBrowserWithProxyParent(
      browser,
      proxyRouteMultipleRoutes,
      [{ paths: ["/data/*"] }, { paths: ["*.csv"] }],
      { "/data/report.csv": "Hello, First Match!" },
      "Hello, First Match!",
    );
  });
});

describe("Proxy HTTP semantics", () => {
  const files = (script: string) => ({
    "index.html":
      '<!DOCTYPE html><html><body><script src="index.js"></script></body></html>',
    "index.js": script,
  });
  it("preserves query strings and explicit upstream status", async () => {
    await testInBrowserWithProxyParent(
      browser,
      files(
        'fetch("/api-data/weather?city=Albany").then(r => console.log(r.status))',
      ),
      [{ paths: ["/api-data/*"] }],
      { "/api-data/weather?city=Albany": { status: 429, error: "Limited" } },
      "429",
    );
  });
  it("rejects non-GET proxy fetches locally", async () => {
    await testInBrowserWithProxyParent(
      browser,
      files(
        'fetch("/api-data/weather", { method: "POST" }).then(r => console.log(r.status))',
      ),
      [{ paths: ["/api-data/*"] }],
      { "/api-data/weather": "Unexpected parent dispatch" },
      "405",
    );
  });
  it("sets XHR status from the proxy response", async () => {
    await testInBrowserWithProxyParent(
      browser,
      files(
        'const xhr = new XMLHttpRequest(); xhr.open("GET", "/api-data/weather"); xhr.onload = () => console.log(xhr.status); xhr.send();',
      ),
      [{ paths: ["/api-data/*"] }],
      { "/api-data/weather": { status: 503, error: "Unavailable" } },
      "503",
    );
  });
});

describe("Binary project assets in opaque iframe", () => {
  type AssetReply = {
    bytes?: number[];
    content?: string;
    mimeType?: string;
    status?: number;
    error?: string;
    malformed?: boolean;
    delay?: number;
  };
  const paths = [{ paths: ["/assets/*"], media: true }, { paths: ["/data/*"] }];
  // One second of 8-bit mono PCM silence, valid RIFF/WAV, no external fixtures.
  const wav = () => {
    const buffer = new ArrayBuffer(44 + 8000);
    const view = new DataView(buffer);
    const bytes = new Uint8Array(buffer);
    const ascii = (offset: number, text: string) =>
      bytes.set(new TextEncoder().encode(text), offset);
    ascii(0, "RIFF");
    view.setUint32(4, buffer.byteLength - 8, true);
    ascii(8, "WAVE");
    ascii(12, "fmt ");
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, 8000, true);
    view.setUint32(28, 8000, true);
    view.setUint16(32, 1, true);
    view.setUint16(34, 8, true);
    ascii(36, "data");
    view.setUint32(40, 8000, true);
    bytes.fill(128, 44);
    return Array.from(bytes);
  };
  const audioReply = () => ({ bytes: wav(), mimeType: "audio/wav" });

  async function withFrame(
    replies: Record<string, AssetReply>,
    body: string,
    run: (
      frame: import("puppeteer").Frame,
      page: import("puppeteer").Page,
    ) => Promise<void>,
    timeout = 1500,
    runtimeRoutes = false,
  ) {
    const page = await browser.newPage();
    try {
      await page.setContent('<iframe sandbox="allow-scripts"></iframe>');
      const html = magicSandbox(
        { "index.html": "<html><head></head><body>" + body + "</body></html>" },
        {
          proxyRoutes: runtimeRoutes ? undefined : paths,
          proxyTimeoutMs: timeout,
        },
      );
      await page.evaluate(
        (map, srcdoc) => {
          const iframe = document.querySelector("iframe")!;
          const requests: string[] = [];
          Object.assign(window, { assetRequests: requests });
          window.addEventListener("message", (event) => {
            if (
              event.source !== iframe.contentWindow ||
              event.origin !== "null" ||
              event.data?.type !== "proxyRequest"
            )
              return;
            const { requestId, path } = event.data;
            requests.push(path);
            if (!Object.prototype.hasOwnProperty.call(map, path)) return;
            const { bytes, malformed, delay, ...rest } = map[path];
            const payload = {
              type: "proxyResponse",
              requestId,
              ...rest,
              ...(malformed
                ? { bytes: "not an ArrayBuffer" }
                : bytes !== undefined
                  ? { bytes: Uint8Array.from(bytes).buffer }
                  : {}),
            };
            setTimeout(
              () => iframe.contentWindow?.postMessage(payload, "*"),
              delay ?? 0,
            );
          });
          iframe.srcdoc = srcdoc;
        },
        replies,
        html,
      );
      const handle = await page.$("iframe");
      const frame = await handle?.contentFrame();
      if (!frame) throw new Error("Missing test frame");
      await frame.waitForFunction(
        () =>
          "__magicSandboxResolveAssetURL" in window &&
          document.readyState !== "loading",
      );
      await run(frame, page);
    } finally {
      await page.close();
    }
  }

  it("preserves every byte, MIME and independent reads across fetch and Blob", async () => {
    const bytes = [0, 1, 127, 128, 255, 0, 42];
    await withFrame(
      { "/assets/sample.mp3": { bytes, mimeType: "audio/mpeg" } },
      "",
      async (frame) => {
        const result = await frame.evaluate(async () => {
          const r = await fetch("/assets/sample.mp3");
          const first = new Uint8Array(await r.arrayBuffer());
          first[0] = 99;
          const blob = await r.blob();
          return {
            ok: r.ok,
            status: r.status,
            header: r.headers.get("content-type"),
            bytes: Array.from(new Uint8Array(await r.arrayBuffer())),
            blobBytes: Array.from(new Uint8Array(await blob.arrayBuffer())),
            blobType: blob.type,
          };
        });
        expect(result).toEqual({
          ok: true,
          status: 200,
          header: "audio/mpeg",
          bytes,
          blobBytes: bytes,
          blobType: "audio/mpeg",
        });
      },
    );
  });

  it("retains legacy Unicode text and JSON, with UTF-8 binary views", async () => {
    const content = '{"name":"café 🎵"}';
    await withFrame({ "/data/text.json": { content } }, "", async (frame) => {
      expect(
        await frame.evaluate(async () => {
          const r = await fetch("/data/text.json");
          return [
            await r.text(),
            (await r.json()).name,
            new TextDecoder().decode(await r.arrayBuffer()),
          ];
        }),
      ).toEqual([content, "café 🎵", content]);
    });
  });

  it("supports empty binary bodies and rejects ambiguous or malformed replies", async () => {
    await withFrame(
      {
        "/assets/empty": { bytes: [] },
        "/assets/bad": { malformed: true },
        "/assets/ambiguous": { bytes: [1], content: "text" },
        "/assets/no-body": {},
        "/assets/error": { status: 403, error: "Denied" },
      },
      "",
      async (frame) => {
        expect(
          await frame.evaluate(async () => {
            const empty = await fetch("/assets/empty");
            const errors = await Promise.all(
              ["bad", "ambiguous", "no-body", "error"].map(async (name) => {
                const response = await fetch("/assets/" + name);
                const rejected = await response.arrayBuffer().then(
                  () => false,
                  () => true,
                );
                return [response.status, response.ok, rejected];
              }),
            );
            return [(await empty.arrayBuffer()).byteLength, errors];
          }),
        ).toEqual([
          0,
          [
            [502, false, true],
            [502, false, true],
            [502, false, true],
            [403, false, true],
          ],
        ]);
      },
    );
  });

  it("handles proxied XHR arraybuffer, blob, JSON and text with content type", async () => {
    await withFrame(
      {
        "/assets/bytes": { bytes: [0, 255, 7], mimeType: "audio/mpeg" },
        "/data/json": { content: '{"ok":true}', mimeType: "application/json" },
      },
      "",
      async (frame) => {
        expect(
          await frame.evaluate(async () => {
            const load = (path: string, type: XMLHttpRequestResponseType) =>
              new Promise<XMLHttpRequest>((resolve) => {
                const xhr = new XMLHttpRequest();
                xhr.open("GET", path);
                xhr.responseType = type;
                xhr.onload = () => resolve(xhr);
                xhr.send();
              });
            const a = await load("/assets/bytes", "arraybuffer");
            const b = await load("/assets/bytes", "blob");
            const j = await load("/data/json", "json");
            const t = await load("/data/json", "text");
            return [
              Array.from(new Uint8Array(a.response)),
              a.status,
              a.readyState,
              a.getResponseHeader("Content-Type"),
              b.response.type,
              Array.from(new Uint8Array(await b.response.arrayBuffer())),
              j.response,
              t.responseText,
              t.response,
            ];
          }),
        ).toEqual([
          [0, 255, 7],
          200,
          4,
          "audio/mpeg",
          "audio/mpeg",
          [0, 255, 7],
          { ok: true },
          '{"ok":true}',
          '{"ok":true}',
        ]);
      },
    );
  });

  it("provides an explicit revocable asset URL and decodes WAV through Web Audio", async () => {
    await withFrame({ "/assets/tone.wav": audioReply() }, "", async (frame) => {
      expect(
        await frame.evaluate(async () => {
          const resolve = (
            window as unknown as {
              __magicSandboxResolveAssetURL: (path: string) => Promise<string>;
            }
          ).__magicSandboxResolveAssetURL;
          const url = await resolve("/assets/tone.wav");
          const bytes = await (await fetch(url)).arrayBuffer();
          const context = new AudioContext();
          const decoded = await context.decodeAudioData(bytes);
          await context.close();
          URL.revokeObjectURL(url);
          const revoked = await fetch(url).then(
            () => false,
            () => true,
          );
          return [
            url.startsWith("blob:"),
            decoded.numberOfChannels,
            Math.round(decoded.duration),
            revoked,
          ];
        }),
      ).toEqual([true, 1, 1, true]);
    });
  });

  it("loads literal audio, source children, new Audio(), src assignment and setAttribute", async () => {
    await withFrame(
      { "/assets/tone.wav": audioReply() },
      '<audio id="static" preload="metadata" src="/assets/tone.wav"></audio>' +
        '<audio id="nested" preload="metadata"><source src="/assets/tone.wav" type="audio/wav"></audio>',
      async (frame, page) => {
        await frame.evaluate(() => {
          const a = new Audio("/assets/tone.wav");
          a.id = "constructor";
          document.body.append(a);
          const b = document.createElement("audio");
          b.id = "property";
          b.src = "/assets/tone.wav";
          document.body.append(b);
          const c = document.createElement("audio");
          c.id = "attribute";
          c.setAttribute("src", "/assets/tone.wav");
          document.body.append(c);
        });
        await frame.waitForFunction(
          () =>
            document.querySelectorAll("audio").length === 5 &&
            Array.from(document.querySelectorAll("audio")).every(
              (a) => a.readyState >= 1,
            ),
        );
        expect(
          await frame.evaluate(() =>
            Array.from(document.querySelectorAll("audio")).map((a) => [
              a.currentSrc.startsWith("blob:"),
              Math.round(a.duration),
            ]),
          ),
        ).toEqual(Array.from({ length: 5 }, () => [true, 1]));
        expect(
          await page.evaluate(
            () =>
              (window as unknown as { assetRequests: string[] }).assetRequests,
          ),
        ).toEqual(Array(5).fill("/assets/tone.wav"));
      },
    );
  });

  it("rejects stale media responses and revokes the previous object URL on replacement", async () => {
    await withFrame(
      {
        "/assets/slow.wav": { ...audioReply(), delay: 200 },
        "/assets/fast.wav": audioReply(),
      },
      "",
      async (frame) => {
        const result = await frame.evaluate(async () => {
          const audio = new Audio("/assets/slow.wav");
          audio.src = "/assets/fast.wav";
          await new Promise<void>((resolve, reject) => {
            audio.onloadedmetadata = () => resolve();
            audio.onerror = () => reject(new Error("Media load failed"));
          });
          const url = audio.src;
          await new Promise((resolve) => setTimeout(resolve, 300));
          const same = audio.src === url;
          audio.removeAttribute("src");
          return [
            same,
            audio.hasAttribute("src"),
            await fetch(url).then(
              () => false,
              () => true,
            ),
          ];
        });
        expect(result).toEqual([true, false, true]);
      },
    );
  });

  it("reports failed and non-media MIME loads without assigning a native source", async () => {
    await withFrame(
      {
        "/assets/bad.wav": { bytes: [1, 2], mimeType: "text/html" },
        "/assets/missing.wav": { status: 404 },
      },
      "",
      async (frame) => {
        expect(
          await frame.evaluate(async () => {
            return Promise.all(
              ["bad", "missing"].map(
                (name) =>
                  new Promise<boolean>((resolve) => {
                    const audio = new Audio();
                    audio.onerror = () => resolve(!audio.hasAttribute("src"));
                    audio.src = "/assets/" + name + ".wav";
                  }),
              ),
            );
          }),
        ).toEqual([true, true]);
      },
    );
  });

  it("does not dispatch external, nonmatching or non-GET media requests", async () => {
    await withFrame({}, "", async (frame, page) => {
      expect(
        await frame.evaluate(async () => {
          const audio = new Audio("https://example.invalid/assets/tone.wav");
          const data = new Audio("data:audio/wav;base64,");
          const ordinary = new Audio("/other/tone.wav");
          const r = await fetch("/assets/tone.wav", { method: "POST" });
          return [
            audio.getAttribute("src"),
            data.getAttribute("src"),
            ordinary.getAttribute("src"),
            r.status,
          ];
        }),
      ).toEqual([
        "https://example.invalid/assets/tone.wav",
        "data:audio/wav;base64,",
        "/other/tone.wav",
        405,
      ]);
      expect(
        await page.evaluate(
          () =>
            (window as unknown as { assetRequests: string[] }).assetRequests,
        ),
      ).toEqual([]);
    });
  });

  it("ignores child-origin forged replies and times out when the parent does not respond", async () => {
    await withFrame(
      {},
      "",
      async (frame) => {
        expect(
          await frame.evaluate(async () => {
            window.postMessage(
              {
                type: "proxyResponse",
                requestId: "fake",
                bytes: new ArrayBuffer(1),
              },
              "*",
            );
            const r = await fetch("/assets/never");
            return [r.status, r.ok];
          }),
        ).toEqual([504, false]);
      },
      75,
    );
  });

  it("does not complete an aborted proxy XHR or overwrite a reused request", async () => {
    await withFrame(
      {
        "/assets/slow": { bytes: [1], delay: 200 },
        "/assets/fast": { bytes: [2] },
      },
      "",
      async (frame) => {
        expect(
          await frame.evaluate(async () => {
            const xhr = new XMLHttpRequest();
            let loads = 0;
            let aborts = 0;
            xhr.onabort = () => aborts++;
            xhr.open("GET", "/assets/slow");
            xhr.responseType = "arraybuffer";
            xhr.onload = () => loads++;
            xhr.send();
            xhr.abort();
            xhr.open("GET", "/assets/fast");
            xhr.send();
            await new Promise((resolve) => setTimeout(resolve, 300));
            return [loads, aborts, Array.from(new Uint8Array(xhr.response))];
          }),
        ).toEqual([1, 1, [2]]);
      },
    );
  });

  it("resolves runtime-injected media routes and dynamically inserted inert markup", async () => {
    await withFrame(
      { "/assets/tone.wav": audioReply() },
      '<script>window.__magicSandboxProxyRoutes = [{paths:["/assets/*"],media:true}];</script>' +
        '<audio id="runtime" data-magic-sandbox-src="/assets/tone.wav" preload="metadata"></audio>',
      async (frame, page) => {
        await frame.evaluate(() => {
          document.body.insertAdjacentHTML(
            "beforeend",
            '<audio id="dynamic" data-magic-sandbox-src="/assets/tone.wav" preload="metadata"></audio>',
          );
        });
        await frame.waitForFunction(
          () =>
            document.querySelectorAll("audio").length === 2 &&
            Array.from(document.querySelectorAll("audio")).every(
              (a) => a.readyState >= 1,
            ),
        );
        expect(
          await frame.evaluate(() =>
            Array.from(document.querySelectorAll("audio")).map((a) =>
              a.currentSrc.startsWith("blob:"),
            ),
          ),
        ).toEqual([true, true]);
        expect(
          await page.evaluate(
            () =>
              (window as unknown as { assetRequests: string[] }).assetRequests,
          ),
        ).toEqual(["/assets/tone.wav", "/assets/tone.wav"]);
      },
      1500,
      true,
    );
  });

  it("only rewrites matching static src attributes; preserves raw text and unrelated attributes", () => {
    const html = magicSandbox(
      {
        "index.html":
          '<html><body><!-- <audio src="/assets/comment.wav"> -->' +
          "<script>const s = '<audio src=\"/assets/script.wav\">';</script>" +
          '<audio title=\'src="/assets/title.wav"\' SRC="/assets/yes.wav"></audio>' +
          "<video src=https://example.invalid/remote.mp4></video>" +
          '<audio src="/data/ordinary.wav"></audio></body></html>',
      },
      { proxyRoutes: paths },
    );
    expect(html).toContain('data-magic-sandbox-src="/assets/yes.wav"');
    expect(html).toContain('<!-- <audio src="/assets/comment.wav"> -->');
    expect(html).toContain('<audio src="/assets/script.wav">');
    expect(html).toContain("title='src=\"/assets/title.wav\"'");
    expect(html).toContain("src=https://example.invalid/remote.mp4");
    expect(html).toContain('<audio src="/data/ordinary.wav">');
  });
});
