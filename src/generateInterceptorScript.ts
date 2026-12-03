/**
 * Generates the script that intercepts XMLHttpRequest and fetch calls.
 *
 * @param fileNames - Names of inlined files to serve from embedded data
 * @param filesString - URI-encoded JSON string of file contents
 * @param proxyRoutes - Optional routes to proxy to parent window via postMessage
 * @param proxyTimeoutMs - Timeout in ms for proxy requests (default 30000)
 */
export function generateInterceptorScript(
  fileNames: string[],
  filesString: string,
  proxyRoutes?: { paths: string[]; media?: boolean }[],
  proxyTimeoutMs?: number,
): string {
  const proxyConfig = proxyRoutes
    ? JSON.stringify(proxyRoutes).replace(/</g, "\\u003c")
    : "null";
  const timeoutVal = proxyTimeoutMs ?? 30000;

  return `<script>
  (function() {
    // Store file data for interception
    const __filesURI = "${filesString}";
    const __files = JSON.parse(decodeURIComponent(__filesURI));
    const __fileNames = ${JSON.stringify(fileNames)};
    let __proxyRoutes = ${proxyConfig} || (window.__magicSandboxProxyRoutes || null);

    // If proxy routes were provided via window variable, use them
    if (!__proxyRoutes && window.__magicSandboxProxyRoutes) {
      __proxyRoutes = window.__magicSandboxProxyRoutes;
    }

    // Helper: normalise a URL for matching
    function __normalizeUrl(url) {
      if (typeof url !== 'string') return '';
      let u = url;
      // Remove ./ prefix
      if (u.startsWith('./')) u = u.substring(2);
      // Fix blob:// protocol
      u = u.replace('blob://', 'http://');
      return u;
    }

    // Helper: check if a URL matches a proxy route path pattern
    function __matchesProxy(url, pattern) {
      if (url === pattern) return true;
      // Pattern like "/data/*" matches "/data/foo.csv"
      if (pattern.endsWith('/*') && url.startsWith(pattern.slice(0, -1))) return true;
      // Pattern like "*.csv" matches any CSV file
      if (pattern.startsWith('*') && url.endsWith(pattern.slice(1))) return true;
      return false;
    }

    // Shared response contract: structured-cloned bytes or legacy UTF-8 text.
    function __proxyResult(url, d) {
      var status = Number.isInteger(d.status) && d.status >= 200 && d.status <= 599
        ? d.status : (d.error ? 404 : 200);
      var mime = typeof d.mimeType === 'string' &&
        /^[a-z0-9!#    // Helper: resolve a proxied request via postMessage to parent^_.+-]+\\/[a-z0-9!#    // Helper: resolve a proxied request via postMessage to parent^_.+-]+$/i.test(d.mimeType)
        ? d.mimeType.toLowerCase() : '';
      var binary = d.bytes instanceof ArrayBuffer;
      var hasBytes = Object.prototype.hasOwnProperty.call(d, 'bytes');
      var hasText = typeof d.content === 'string';
      var error = d.error || status < 200 || status >= 300;
      if (!error && ((hasBytes && !binary) || (hasBytes && hasText) ||
          (!binary && !hasText && status !== 204 && status !== 205))) {
        status = 502;
        error = 'Invalid proxy response body';
      }
      if (error && status >= 200 && status < 300) status = 502;
      var message = typeof error === 'string' ? error : 'Proxy request failed';
      var content = hasText ? d.content : '';
      var body = error ? new ArrayBuffer(0) :
        (binary ? d.bytes : new TextEncoder().encode(content).buffer);
      var type = mime || (binary ? 'application/octet-stream' : 'text/plain');
      function text() {
        return Promise.resolve(error ? '' : (binary ? new TextDecoder().decode(body) : content));
      }
      return {
        ok: !error, status: status, statusText: error ? (status === 404 ? 'Not Found' : 'Proxy Error') : 'OK',
        url: url, headers: new Headers(error ? {} : { 'Content-Type': type }),
        text: text,
        json: function() {
          return error ? Promise.reject(new Error(message)) : text().then(JSON.parse);
        },
        blob: function() {
          return error ? Promise.reject(new Error(message)) : Promise.resolve(new Blob([body], { type: type }));
        },
        arrayBuffer: function() {
          return error ? Promise.reject(new Error(message)) : Promise.resolve(body.slice(0));
        }
      };
    }

    // Helper: resolve a proxied request via postMessage to parent
    function __proxyFetch(url, normalizedUrl, method) {
      if (String(method || 'GET').toUpperCase() !== 'GET') {
        return Promise.resolve({
          ok: false, status: 405, statusText: 'Method Not Allowed', url: url,
          text: function() { return Promise.resolve(''); },
          json: function() { return Promise.reject(new Error('Method not allowed')); },
          blob: function() { return Promise.reject(new Error('Method not allowed')); },
          arrayBuffer: function() { return Promise.reject(new Error('Method not allowed')); },
        });
      }
      return new Promise(function(resolve, reject) {
        var requestId = Math.random().toString(36).slice(2);
        var timedOut = false;
        var timeoutId = setTimeout(function() {
          timedOut = true;
          window.removeEventListener('message', handler);
          resolve({
            ok: false, status: 504, statusText: 'Proxy Timeout',
            url: url,
            text: function() { return Promise.resolve(''); },
            json: function() { return Promise.reject(new Error('Proxy timeout')); },
            blob: function() { return Promise.reject(new Error('Proxy timeout')); },
            arrayBuffer: function() { return Promise.reject(new Error('Proxy timeout')); },
          });
        }, ${timeoutVal});
        function handler(event) {
          if (timedOut) return;
          if (event.source === window.parent && event.data && event.data.type === 'proxyResponse' && event.data.requestId === requestId) {
            clearTimeout(timeoutId);
            window.removeEventListener('message', handler);
            resolve(__proxyResult(url, event.data));
          }
        }
        window.addEventListener('message', handler);
        window.parent.postMessage({
          type: 'proxyRequest',
          requestId: requestId,
          path: normalizedUrl,
          method: 'GET',
        }, '*');
      });
    }

    // Check if a URL matches any proxy route (returns the matching pattern or null)
    // Lazily re-checks window.__magicSandboxProxyRoutes at request time for runtime injection.
    function __findProxyRoute(url) {
      var routes = __proxyRoutes;
      if (!routes && window.__magicSandboxProxyRoutes) {
        routes = window.__magicSandboxProxyRoutes;
      }
      if (!routes) return null;
      for (var i = 0; i < routes.length; i++) {
        var route = routes[i];
        for (var j = 0; j < route.paths.length; j++) {
          if (__matchesProxy(url, route.paths[j])) {
            return route;
          }
        }
      }
      return null;
    }
  
    // Media opt-in is independent of ordinary dataset proxy routes.
    function __mediaPath(value) {
      if (typeof value !== 'string' || !value ||
          value.startsWith('//') || /^[a-z][a-z0-9+.-]*:/i.test(value)) return null;
      var path = __normalizeUrl(value);
      var routes = __proxyRoutes || window.__magicSandboxProxyRoutes || [];
      return routes.some(function(route) {
        return route.media === true && route.paths.some(function(pattern) {
          return __matchesProxy(path, pattern);
        });
      }) ? path : null;
    }

    // Caller owns URLs returned by this explicit API and must revoke them.
    window.__magicSandboxResolveAssetURL = async function(path) {
      var normalized = __normalizeUrl(path);
      if (typeof path !== 'string' || path.startsWith('//') ||
          /^[a-z][a-z0-9+.-]*:/i.test(path) || !__findProxyRoute(normalized)) {
        throw new Error('No matching asset proxy route');
      }
      var response = await __proxyFetch(path, normalized, 'GET');
      if (!response.ok) throw new Error('Asset proxy failed: ' + response.status);
      return URL.createObjectURL(await response.blob());
    };

    // Only audio/video and source elements are intercepted; no arbitrary URLs.
    const nativeSet = Element.prototype.setAttribute;
    const nativeRemove = Element.prototype.removeAttribute;
    const mediaStates = new WeakMap();
    const liveURLs = new Set();
    const marker = 'data-magic-sandbox-src';
    function isMedia(element) {
      return element instanceof HTMLMediaElement || element instanceof HTMLSourceElement;
    }
    function clearMedia(element) {
      var state = mediaStates.get(element);
      if (state && state.url) {
        URL.revokeObjectURL(state.url);
        liveURLs.delete(state.url);
      }
      mediaStates.delete(element);
    }
    function setMedia(element, value) {
      var path = __mediaPath(value);
      clearMedia(element);
      if (!path) {
        nativeSet.call(element, 'src', value);
        return;
      }
      nativeRemove.call(element, 'src');
      var state = {};
      mediaStates.set(element, state);
      state.pending = __proxyFetch(value, path, 'GET').then(async function(response) {
        if (mediaStates.get(element) !== state) return;
        if (!response.ok) throw new Error('Media proxy failed: ' + response.status);
        var blob = await response.blob();
        if (!/^(audio|video)\\//i.test(blob.type) && blob.type !== 'application/ogg') {
          throw new Error('Unsupported media MIME type');
        }
        if (mediaStates.get(element) !== state) return;
        var url = URL.createObjectURL(blob);
        state.url = url;
        liveURLs.add(url);
        nativeSet.call(element, 'src', url);
        if (element instanceof HTMLSourceElement &&
            element.parentElement instanceof HTMLMediaElement) element.parentElement.load();
      }).catch(function() {
        if (mediaStates.get(element) === state) {
          state.failed = true;
          element.dispatchEvent(new Event('error'));
        }
      });
    }
    Element.prototype.setAttribute = function(name, value) {
      if (isMedia(this) && String(name).toLowerCase() === 'src') {
        nativeRemove.call(this, marker);
        setMedia(this, String(value));
      } else nativeSet.call(this, name, value);
    };
    Element.prototype.removeAttribute = function(name) {
      if (isMedia(this) && String(name).toLowerCase() === 'src') {
        nativeRemove.call(this, marker);
        clearMedia(this);
      }
      nativeRemove.call(this, name);
    };
    [HTMLMediaElement.prototype, HTMLSourceElement.prototype].forEach(function(proto) {
      var descriptor = Object.getOwnPropertyDescriptor(proto, 'src');
      if (!descriptor || !descriptor.configurable) return;
      Object.defineProperty(proto, 'src', {
        configurable: true, enumerable: descriptor.enumerable, get: descriptor.get,
        set: function(value) {
          nativeRemove.call(this, marker);
          setMedia(this, String(value));
        }
      });
    });
    const NativeAudio = window.Audio;
    window.Audio = function Audio(src) {
      var audio = new NativeAudio();
      if (arguments.length) audio.src = src;
      return audio;
    };
    window.Audio.prototype = NativeAudio.prototype;
    const nativePlay = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function() {
      var element = this;
      var state = mediaStates.get(element);
      if (!state || !state.pending || state.url) return nativePlay.call(element);
      return state.pending.then(function() {
        if (mediaStates.get(element) !== state || !state.url) {
          throw new DOMException('Media source unavailable or replaced', 'AbortError');
        }
        return nativePlay.call(element);
      });
    };
    function hydrateMedia(element) {
      if (!isMedia(element) || !element.hasAttribute(marker)) return;
      var value = element.getAttribute(marker);
      nativeRemove.call(element, marker);
      setMedia(element, value);
    }
    // The HTML generator makes matching static src attributes inert before parsing.
    // Explicit data-magic-sandbox-src also supports routes injected at runtime.
    function scanMedia(node) {
      if (node.nodeType !== 1) return;
      hydrateMedia(node);
      node.querySelectorAll('audio[' + marker + '],video[' + marker + '],source[' + marker + ']').forEach(hydrateMedia);
    }
    const mediaObserver = new MutationObserver(function(records) {
      records.forEach(function(record) {
        if (record.type === 'attributes') hydrateMedia(record.target);
        else record.addedNodes.forEach(scanMedia);
      });
    });
    mediaObserver.observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: [marker] });
    window.addEventListener('pagehide', function(event) {
      if (event.persisted) return;
      mediaObserver.disconnect();
      liveURLs.forEach(function(url) { URL.revokeObjectURL(url); });
      liveURLs.clear();
    });

    // Override XMLHttpRequest
    const OriginalXHR = window.XMLHttpRequest;
    window.XMLHttpRequest = function() {
      this.xhr = new OriginalXHR();
      return this;
    };
  
    // Override open method to intercept file requests
    window.XMLHttpRequest.prototype.open = function(method, url, async, user, password) {
      this.proxyGeneration = (this.proxyGeneration || 0) + 1;
      this.proxyPath = null;
      this.file = null;
      this.proxyHeaders = null;
      const normalizedUrl = __normalizeUrl(url);
      
      const proxyRoute = __findProxyRoute(normalizedUrl);
      if (proxyRoute) {
        this.proxyPath = normalizedUrl;
        this.proxyMethod = method;
        this.readyState = 1;
        this.status = 0;
        return;
      }
      
      if (__fileNames.includes(normalizedUrl)) {
        this.file = normalizedUrl;
        this.responseText = __files[normalizedUrl];
        
        // Handle XML files
        if (normalizedUrl.endsWith(".xml")) {
          try {
            const parser = new DOMParser();
            this.responseXML = parser.parseFromString(this.responseText, "text/xml");
          } catch (e) {}
        }
        
        // Mark as completed
        this.readyState = 4;
        this.status = 200;
      } else {
        // Pass through to real XHR
        this.xhr.open(method, url, async, user, password);
      }
    };
  
    // Implement other XHR methods
    window.XMLHttpRequest.prototype.setRequestHeader = function(header, value) {
      if (this.file || this.proxyPath) return;
      return this.xhr.setRequestHeader(header, value);
    };
    
    window.XMLHttpRequest.prototype.abort = function() {
      if (this.proxyPath) {
        this.proxyGeneration++;
        this.readyState = 0;
        this.status = 0;
        if (this.onabort) this.onabort();
        return;
      }
      return this.xhr.abort();
    };
    
    window.XMLHttpRequest.prototype.getAllResponseHeaders = function() {
      if (this.proxyPath) {
        var type = this.proxyHeaders && this.proxyHeaders.get('content-type');
        return type ? 'content-type: ' + type + '\\r\\n' : '';
      }
      return this.xhr.getAllResponseHeaders();
    };
    
    window.XMLHttpRequest.prototype.getResponseHeader = function(header) {
      if (this.proxyPath) return this.proxyHeaders ? this.proxyHeaders.get(header) : null;
      return this.xhr.getResponseHeader(header);
    };
    
    window.XMLHttpRequest.prototype.overrideMimeType = function(mime) {
      return this.xhr.overrideMimeType(mime);
    };
    
    window.XMLHttpRequest.prototype.send = function(data) {
      const that = this;
      
      // Handle proxy routes via postMessage
      if (that.proxyPath) {
        const generation = that.proxyGeneration;
        __proxyFetch(null, that.proxyPath, that.proxyMethod).then(async function(response) {
          const type = that.responseType || '';
          let value = null;
          let text = '';
          if (response.ok) {
            if (type === 'arraybuffer') value = await response.arrayBuffer();
            else if (type === 'blob') value = await response.blob();
            else if (type === 'json') {
              try { value = await response.json(); } catch (_) { value = null; }
            } else {
              text = await response.text();
              value = text;
            }
          }
          if (that.proxyGeneration !== generation) return;
          that.readyState = 4;
          that.status = response.status;
          that.statusText = response.statusText;
          that.proxyHeaders = response.headers || null;
          that.response = value;
          that.responseText = text;
          if (that.onreadystatechange) that.onreadystatechange();
          if (that.onload) that.onload();
        });
        return;
      }
      
      // Process in next tick to support libraries that attach handlers after send
      setTimeout(() => {
        // Wire up event handlers
        that.xhr.onerror = that.onerror;
        that.xhr.onprogress = that.onprogress;
        
        if (that.responseType || that.responseType === '') {
          that.xhr.responseType = that.responseType;
        }
        
        // Handle onload
        if (that.onload) {
          const onload = that.onload;
          that.xhr.onload = that.onload = function() {
            try {
              that.response = this.response;
              that.readyState = this.readyState;
              that.status = this.status;
              that.statusText = this.statusText;
            } catch (e) {}
            
            try {
              if (that.responseType === '') {
                that.responseXML = this.responseXML;
                that.responseText = this.responseText;
              }
              if (that.responseType === 'text') {
                that.responseText = this.responseText;
              }
            } catch (e) {}
            
            onload();
          };
        }
        
        // Handle onreadystatechange
        if (that.onreadystatechange) {
          const ready = that.onreadystatechange;
          that.xhr.onreadystatechange = function() {
            try {
              that.readyState = this.readyState;
              that.responseText = this.responseText;
              that.responseXML = this.responseXML;
              that.responseType = this.responseType;
              that.status = this.status;
              that.statusText = this.statusText;
            } catch (e) {}
            
            ready();
          };
        }
        
        // For local files, trigger callbacks directly
        if (that.file) {
          if (that.onreadystatechange) {
            return that.onreadystatechange();
          }
          if (that.onload) {
            return that.onload();
          }
        }
        
        // For real requests, pass through
        that.xhr.send(data);
      }, 0);
    };
  
    // Override fetch API
    const originalFetch = window.fetch;
    window.fetch = function(input, init) {
      let url = input;
      
      if (input instanceof Request) {
        url = input.url;
      } else if (input instanceof URL) {
        url = input.href;
      }
      
      const normalizedUrl = __normalizeUrl(url);
      
      // Check proxy routes FIRST
      const proxyRoute = __findProxyRoute(normalizedUrl);
      if (proxyRoute) {
        return __proxyFetch(url, normalizedUrl, (init && init.method) || (input instanceof Request ? input.method : 'GET'));
      }
      
      // Intercept requests for local files
      if (__fileNames.includes(normalizedUrl)) {
        const responseText = __files[normalizedUrl];
        
        return Promise.resolve({
          ok: true,
          status: 200,
          statusText: 'ok',
          url: url,
          text: () => Promise.resolve(responseText),
          json: () => Promise.resolve(JSON.parse(responseText)),
          blob: () => Promise.resolve(new Blob([responseText])),
          arrayBuffer: () => {
            const buffer = new ArrayBuffer(responseText.length * 2);
            const bufferView = new Uint16Array(buffer);
            
            for (let i = 0; i < responseText.length; i++) {
              bufferView[i] = responseText.charCodeAt(i);
            }
            
            return Promise.resolve(buffer);
          }
        });
      }
      
      // Pass through to original fetch
      return originalFetch(input, init);
    };
  })();
  </script>`;
}
