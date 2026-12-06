import type { FileCollection } from "@vizhub/viz-types";
import { fixProtocollessUrls } from "./fixProtocollessUrls.js";
import { generateInterceptorScript } from "./generateInterceptorScript.js";

export type { FileCollection } from "@vizhub/viz-types";

/**
 * A proxy route tells magic-sandbox to forward matching file requests
 * to the parent window via postMessage instead of serving inlined content.
 * Used for project-level dataset resolution at runtime.
 */
export interface ProxyRoute {
  /** File path patterns that should be proxied (e.g., "/data/*", "data.csv") */
  paths: string[];
  /** Opt in to resolving audio/video src paths through the binary proxy. */
  media?: boolean;
}

/**
 * Magic Sandbox
 *
 * Originally created for Blockbuilder by Ian Johnson (@enjalot)
 * Contributors: Geoffery Miller (@georules), Paweł Kowalski (@pavelloz),
 * Erik Hazzard (@erikhazzard), Curran Kelleher (@curran), Micah Stubbs (@micahstubbs)
 *
 * This utility transforms HTML templates and handles file references to create
 * a sandboxed environment that intercepts file requests.
 */

/**
 * Escapes special characters in a string for use in regular expressions
 */
function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Make literal media src attributes inert before the browser can request them.
 * Match only configured virtual paths, never remote URLs. Skip comments, raw
 * text elements and quoted attributes of unrelated elements.
 */
function rewriteMediaSources(html: string, routes: ProxyRoute[]): string {
  const patterns = routes
    .filter((route) => route.media)
    .flatMap((route) => route.paths);
  if (!patterns.length) return html;
  const matches = (value: string) => {
    if (!value || value.startsWith("//") || /^[a-z][a-z0-9+.-]*:/i.test(value))
      return false;
    const path = value.startsWith("./") ? value.slice(2) : value;
    return patterns.some(
      (pattern) =>
        path === pattern ||
        (pattern.endsWith("/*") && path.startsWith(pattern.slice(0, -1))) ||
        (pattern.startsWith("*") && path.endsWith(pattern.slice(1))),
    );
  };
  let rawTag = "";
  // Tokenize tags with quote-aware attribute boundaries; do not inspect raw text.
  return html.replace(
    /<!--[\s\S]*?(?:-->|$)|<(?:[^<>"']|"[^"]*"|'[^']*')+>/g,
    (tag) => {
      const name = /^<(\/?)([a-z][\w:-]*)\b/i.exec(tag);
      if (!name) return tag;
      const closing = !!name[1];
      const kind = name[2].toLowerCase();
      if (rawTag) {
        if (closing && kind === rawTag) rawTag = "";
        return tag;
      }
      if (
        !closing &&
        /^(script|style|textarea|title|xmp|iframe|noembed|noframes|plaintext)$/.test(
          kind,
        )
      ) {
        rawTag = kind;
        return tag;
      }
      if (closing || !/^(audio|video|source)$/.test(kind)) return tag;
      // Parse complete attributes rather than matching src inside quoted values.
      const head = name[0];
      const tail = tag.slice(head.length);
      let seen = false;
      return (
        head +
        tail.replace(
          /(\s+)([^\s=/>]+)(\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?/g,
          (attribute, space: string, key: string, assignment?: string) => {
            if (key.toLowerCase() !== "src" || seen) return attribute;
            seen = true;
            if (!assignment) return attribute;
            const raw = assignment.replace(/^\s*=\s*/, "");
            const value = /^["']/.test(raw) ? raw.slice(1, -1) : raw;
            return matches(value)
              ? space + "data-magic-sandbox-src" + assignment
              : attribute;
          },
        )
      );
    },
  );
}

/**
 * Transforms HTML and files to create a sandboxed environment
 */
export function magicSandbox(
  files: FileCollection,
  options?: { proxyRoutes?: ProxyRoute[]; proxyTimeoutMs?: number },
): string {
  let template = files["index.html"] || "";
  const { "index.html": _, ...remainingFiles } = files;
  // Fix protocol-less URLs (//example.com) to use HTTPS
  template = fixProtocollessUrls(template);
  template = rewriteMediaSources(template, options?.proxyRoutes ?? []);

  // Process files and track which ones need to be handled by XHR/fetch
  const referencedFiles: Record<string, string> = {};

  for (const [filename, fileContent] of Object.entries(remainingFiles)) {
    if (!fileContent) continue;

    // Replace <script src="file.js"> with inline <script>content</script>
    // Preserve any attributes like type="module"
    if (filename.endsWith(".js")) {
      const scriptPattern = new RegExp(
        `<script(.*?)src=["']${escapeRegExp(filename)}["'](.*?)>[\\s\\S]*?<\\/script>`,
        "g",
      );
      if (template.match(scriptPattern)) {
        // Escape dollar signs in the JavaScript content
        const escapedContent = fileContent.replace(/\$/g, "$$$$");
        template = template.replace(
          scriptPattern,
          `<script$1$2>${escapedContent}</script>`,
        );
        continue;
      }
    }

    // Replace <link href="file.css"> with inline <style>content</style>
    if (filename.endsWith(".css")) {
      const linkPattern = new RegExp(
        `<link.*?href=["']${escapeRegExp(filename)}["'].*?>`,
        "g",
      );
      if (template.match(linkPattern)) {
        template = template.replace(
          linkPattern,
          `<style>${fileContent}</style>`,
        );
        continue;
      }
    }

    // Skip HTML files for XHR/fetch interception
    if (!filename.endsWith(".html")) {
      referencedFiles[filename] = fileContent;
    }
  }

  // Encode file references for use in the sandboxed environment
  const fileNames = Object.keys(referencedFiles);
  const filesString = encodeURIComponent(JSON.stringify(referencedFiles));

  // Create the interceptor script
  const interceptorScript = generateInterceptorScript(
    fileNames,
    filesString,
    options?.proxyRoutes,
    options?.proxyTimeoutMs,
  );
  const metaAndScript = `<meta charset="utf-8">${interceptorScript}`;

  // Extract DOCTYPE if present
  let doctype = "";
  const doctypeMatch = template.match(/<!DOCTYPE[^>]*>/i);
  if (doctypeMatch) {
    doctype = doctypeMatch[0];
    // Remove DOCTYPE from the template as we'll add it back at the beginning
    template = template.replace(doctypeMatch[0], "");
  }

  // Insert meta charset and interceptor script in the head
  if (template.includes("<head>")) {
    template = template.replace("<head>", `<head>${metaAndScript}`);
  } else if (template.includes("<html>")) {
    template = template.replace(
      "<html>",
      `<html><head>${metaAndScript}</head>`,
    );
  } else {
    // Fallback for documents without proper HTML structure
    return `${doctype}<html><head>${metaAndScript}</head><body>${template}</body></html>`;
  }

  // Add DOCTYPE back at the beginning
  return `${doctype}${template}`;
}
