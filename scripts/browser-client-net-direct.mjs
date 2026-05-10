import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { readdir } from 'node:fs/promises';

const PIPE_ROOT = '\\\\.\\pipe\\';
const FRAME_BYTES = 4;
const DEFAULT_TIMEOUT = 5000;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isBlankLikeUrl(url) {
  return !url || url === 'about:blank' || url === 'chrome://newtab/' || url === 'chrome://new-tab-page/' || url === 'newtab';
}

function normalizeTargetUrl(url) {
  if (typeof url !== 'string') return url;
  try {
    const parsed = new URL(url);
    if (
      parsed.hostname.includes('1688.com') &&
      parsed.pathname.includes('/selloffer/offer_search.htm') &&
      !parsed.searchParams.has('charset')
    ) {
      parsed.searchParams.set('charset', 'utf8');
    }
    return parsed.toString();
  } catch {
    return url;
  }
}

function build1688SearchUrl(keyword) {
  return `https://s.1688.com/selloffer/offer_search.htm?charset=utf8&keywords=${encodeURIComponent(keyword)}`;
}

function buildAmazonSearchUrl(keyword, marketplace = 'de') {
  const normalizedMarketplace = typeof marketplace === 'string' && marketplace.trim() ? marketplace.trim() : 'de';
  return `https://www.amazon.${normalizedMarketplace}/s?k=${encodeURIComponent(keyword)}`;
}

function encode(message) {
  const body = Buffer.from(JSON.stringify(message), 'utf8');
  const frame = Buffer.allocUnsafe(FRAME_BYTES + body.length);
  if (os.endianness() === 'LE') frame.writeUInt32LE(body.length, 0);
  else frame.writeUInt32BE(body.length, 0);
  body.copy(frame, FRAME_BYTES);
  return frame;
}

function decode(buffer) {
  if (buffer.length < FRAME_BYTES) return null;
  const len = os.endianness() === 'LE' ? buffer.readUInt32LE(0) : buffer.readUInt32BE(0);
  if (buffer.length < FRAME_BYTES + len) return null;
  return JSON.parse(buffer.subarray(FRAME_BYTES, FRAME_BYTES + len).toString('utf8'));
}

function getTurnMetadata() {
  const meta = globalThis.nodeRepl?.requestMeta?.['x-codex-turn-metadata'] || {};
  if (!meta.session_id || !meta.turn_id) throw new Error('Missing required browser session metadata');
  return { session_id: meta.session_id, turn_id: meta.turn_id };
}

async function listPipes() {
  const names = await readdir(PIPE_ROOT);
  return names.filter((name) => name.startsWith('codex-browser-use')).map((name) => path.resolve(PIPE_ROOT, name));
}

async function rpc(pipe, method, params = {}, timeoutMs = DEFAULT_TIMEOUT) {
  return await new Promise((resolve, reject) => {
    const id = method + '-' + Date.now() + '-' + Math.random().toString(16).slice(2);
    let buffer = Buffer.alloc(0);
    let done = false;
    const socket = net.createConnection(pipe);
    const finish = (fn, value) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      socket.removeAllListeners();
      socket.destroy();
      fn(value);
    };
    const timer = setTimeout(() => finish(reject, new Error(method + ' timeout on ' + pipe)), timeoutMs);
    socket.on('connect', () => socket.write(encode({ jsonrpc: '2.0', id, method, params })));
    socket.on('data', (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);
      const msg = decode(buffer);
      if (!msg) return;
      if (msg.error) finish(reject, new Error(msg.error.message || JSON.stringify(msg.error)));
      else finish(resolve, msg.result);
    });
    socket.on('error', (error) => finish(reject, error));
  });
}

async function discover() {
  const failures = [];
  const found = [];
  for (const pipe of await listPipes()) {
    try {
      const info = await rpc(pipe, 'getInfo', getTurnMetadata(), 1500);
      found.push({ pipe, info });
    } catch (error) {
      failures.push({ pipe, message: error.message });
    }
  }
  return { found, failures };
}

function makeImage(base64, mimeType = 'image/jpeg') {
  return {
    mimeType,
    toBase64() {
      return base64;
    },
    toDataUrl() {
      return `data:${mimeType};base64,${base64}`;
    },
  };
}

const PAGE_HELPER_SOURCE = String(function codexDirectPageHelper(strategy, action) {
  function normalize(value) {
    return String(value ?? '').replace(/\s+/g, ' ').trim();
  }

  function matches(value, expected, exact) {
    const actual = normalize(value);
    const target = normalize(expected);
    return exact ? actual === target : actual.includes(target);
  }

  function roleFor(el) {
    const explicit = normalize(el.getAttribute('role'));
    if (explicit) return explicit;
    const tag = el.tagName.toLowerCase();
    if (tag === 'button') return 'button';
    if (tag === 'a' && el.getAttribute('href')) return 'link';
    if (tag === 'textarea') return 'textbox';
    if (tag === 'select') return 'combobox';
    if (tag === 'img') return 'img';
    if (tag === 'input') {
      const type = (el.getAttribute('type') || 'text').toLowerCase();
      if (['button', 'submit', 'reset'].includes(type)) return 'button';
      if (type === 'checkbox') return 'checkbox';
      if (type === 'radio') return 'radio';
      if (['search', 'text', 'email', 'url', 'tel', 'number', 'password'].includes(type)) return 'textbox';
    }
    return '';
  }

  function accessibleName(el) {
    return (
      el.getAttribute('aria-label') ||
      el.getAttribute('title') ||
      el.getAttribute('placeholder') ||
      el.innerText ||
      el.textContent ||
      el.value ||
      ''
    );
  }

  function isVisible(el) {
    if (!(el instanceof Element)) return false;
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse') return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function resolve(current) {
    const base = current.scope ? resolve(current.scope) : [document];
    const roots = Array.isArray(base) ? base : [base];
    const nodes = [];
    for (const scopeRoot of roots) {
      const root = scopeRoot === document ? document : scopeRoot;
      if (current.type === 'css') {
        nodes.push(...Array.from(root.querySelectorAll(current.selector)));
        continue;
      }
      if (current.type === 'placeholder') {
        nodes.push(...Array.from(root.querySelectorAll('input, textarea')).filter((el) => matches(el.getAttribute('placeholder'), current.text, current.exact)));
        continue;
      }
      if (current.type === 'text') {
        nodes.push(...Array.from(root.querySelectorAll('*')).filter((el) => {
          const text = el.innerText || el.textContent || '';
          return text && matches(text, current.text, current.exact);
        }));
        continue;
      }
      if (current.type === 'role') {
        nodes.push(...Array.from(root.querySelectorAll('*')).filter((el) => {
          if (roleFor(el) !== current.role) return false;
          if (!current.name) return true;
          return matches(accessibleName(el), current.name, current.exact);
        }));
        continue;
      }
      if (current.type === 'label') {
        for (const label of Array.from(root.querySelectorAll('label'))) {
          const labelText = label.innerText || label.textContent || '';
          if (!matches(labelText, current.text, current.exact)) continue;
          const forId = label.getAttribute('for');
          if (forId) {
            const target = document.getElementById(forId);
            if (target) nodes.push(target);
          } else {
            const nested = label.querySelector('input, textarea, select, button');
            if (nested) nodes.push(nested);
          }
        }
        continue;
      }
      if (current.type === 'testId') {
        for (const selector of [`[data-testid="${current.value}"]`, `[data-test-id="${current.value}"]`, `[data-test="${current.value}"]`]) {
          nodes.push(...Array.from(root.querySelectorAll(selector)));
        }
      }
    }
    return nodes;
  }

  function firstNode() {
    const nodes = resolve(strategy);
    const visibleNodes = nodes.filter((candidate) => isVisible(candidate));
    const preferredNodes = visibleNodes.length ? visibleNodes : nodes;
    const requestedIndex = Number.isInteger(strategy.index) ? strategy.index : 0;
    return { nodes, preferredNodes, node: preferredNodes[requestedIndex] || null };
  }

  function dispatchInputEvents(el) {
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function bestResultRoot() {
    for (const selector of ['#content_left', '#content', '#results', 'main', '[role="main"]', '.results', '.search-results', '.srp']) {
      const node = document.querySelector(selector);
      if (node && isVisible(node)) return node;
    }
    return document.body || document.documentElement;
  }

  function uniqueTexts(list) {
    const seen = new Set();
    const out = [];
    for (const item of list) {
      const text = normalize(item);
      if (!text || seen.has(text)) continue;
      seen.add(text);
      out.push(text);
    }
    return out;
  }

  function normalizeAmazonPrice(value) {
    const compact = String(value || '').replace(/\s+/g, '');
    const match = compact.match(/([0-9]+),\.?([0-9]{2})/);
    if (match) return `${match[1]}.${match[2]}`;
    return compact;
  }

  function absoluteUrl(href) {
    if (!href) return '';
    try {
      return new URL(href, location.href).toString();
    } catch {
      return href;
    }
  }

  function collectResultItems(root, options) {
    const itemSelectors = options.itemSelectors?.length ? options.itemSelectors : ['.result', '.c-container', '.result-op', '.xpath-log', '[data-log]'];
    const titleSelectors = options.titleSelectors?.length ? options.titleSelectors : ['h3 a', 'h3', '.t a', '.t', 'a'];
    const linkSelectors = options.linkSelectors?.length ? options.linkSelectors : ['h3 a', '.t a', 'a'];
    const summarySelectors = options.summarySelectors?.length ? options.summarySelectors : ['.c-abstract', '.content-right_8Zs40', '.c-span-last', '.c-line-clamp1', '.c-line-clamp2', '.c-line-clamp3', 'p', 'span'];

    let items = [];
    for (const selector of itemSelectors) {
      const found = Array.from(root.querySelectorAll(selector)).filter((el) => isVisible(el));
      if (found.length) {
        items = found;
        break;
      }
    }
    if (!items.length) {
      items = Array.from(root.querySelectorAll('a')).map((link) => link.closest('div, article, li, section') || link).filter((el) => isVisible(el));
    }

    const results = [];
    const seen = new Set();
    for (const item of items) {
      let title = '';
      for (const selector of titleSelectors) {
        const match = item.querySelector(selector);
        if (match && isVisible(match)) {
          title = normalize(match.innerText || match.textContent || '');
          if (title) break;
        }
      }

      let href = '';
      for (const selector of linkSelectors) {
        const match = item.querySelector(selector);
        if (match && match.getAttribute) {
          href = match.getAttribute('href') || '';
          if (href) break;
        }
      }

      const summaryParts = [];
      for (const selector of summarySelectors) {
        const matches = Array.from(item.querySelectorAll(selector)).filter((el) => isVisible(el));
        for (const match of matches) {
          const text = normalize(match.innerText || match.textContent || '');
          if (text && text !== title) summaryParts.push(text);
        }
        if (summaryParts.length) break;
      }

      const summary = uniqueTexts(summaryParts).join(' | ');
      const key = `${title}||${href}||${summary}`;
      if ((!title && !href && !summary) || seen.has(key)) continue;
      seen.add(key);
      results.push({ title, href, summary });
      if (results.length >= (options.limit || 20)) break;
    }
    return results;
  }

  function siteAwareCards(options) {
    const hostname = location.hostname || '';
    if (hostname.includes('amazon.')) {
      const cards = [];
      const items = Array.from(document.querySelectorAll('[data-component-type="s-search-result"]')).filter((el) => isVisible(el));
      for (const item of items) {
        const titleNode = item.querySelector('h2 a span, h2 span');
        const linkNode =
          item.querySelector('a.a-link-normal.s-no-outline') ||
          item.querySelector('h2 a') ||
          item.querySelector('a[href*="/dp/"], a[href*="/gp/"]');
        const priceWhole = item.querySelector('.a-price .a-price-whole');
        const priceFraction = item.querySelector('.a-price .a-price-fraction');
        const ratingNode = item.querySelector('[aria-label*="stars"], [aria-label*="Sterne"], .a-icon-alt');
        const reviewNode = item.querySelector('a[href*="#customerReviews"] span, .a-size-base.s-underline-text');
        const title = normalize(titleNode?.innerText || titleNode?.textContent || '');
        const href = absoluteUrl(linkNode?.href || linkNode?.getAttribute('href') || '');
        const price = normalizeAmazonPrice(`${priceWhole?.textContent || ''}${priceFraction ? '.' + priceFraction.textContent : ''}`);
        const rating = normalize(ratingNode?.getAttribute('aria-label') || ratingNode?.textContent || '');
        const reviews = normalize(reviewNode?.textContent || '');
        if (!title) continue;
        cards.push({ title, href, price, rating, reviews });
        if (cards.length >= (options.limit || 20)) break;
      }
      if (cards.length) return cards;
    }

    if (hostname.includes('1688.com')) {
      if (!location.href.includes('offer_search') && !location.href.includes('selloffer')) return null;

      const wrapperCards = Array.from(
        document.querySelectorAll('.page-offerlist .search-offer-wrapper, .feeds-wrapper .search-offer-wrapper')
      ).filter((el) => {
        if (!isVisible(el)) return false;
        const text = normalize(el.innerText || el.textContent || '');
        return /[¥￥]/.test(text) && text.length > 20;
      });

      if (wrapperCards.length) {
        const cards = [];
        for (const item of wrapperCards) {
          const href = absoluteUrl(item.getAttribute('href') || item.querySelector('a[href]')?.getAttribute('href') || '');
          if (!href || (!href.includes('offer/') && !href.includes('detail.1688.com') && !href.includes('page/index.html?offerId='))) continue;

          const lines = String(item.innerText || item.textContent || '')
            .split(/\n+/)
            .map((line) => normalize(line))
            .filter(Boolean);

          const title =
            lines.find((line) => {
              if (/^[¥￥]/.test(line)) return false;
              if (/^(找相似|商机组货|品类店铺|TOP\d+|后天达|先采后付|退货包运费|回头率.*|已售.*|新人价|限时价)$/.test(line)) return false;
              if (/^(每只|≥\d+|\d+(\.\d+)?万?\+?件)/.test(line)) return false;
              if (/(有限公司|公司|商行|经营部|工贸|瓷业|玻璃制品厂)$/.test(line)) return false;
              return line.length >= 8;
            }) || '';

          const allText = normalize(lines.join(' '));
          const priceMatch = allText.match(/[¥￥]\s*([0-9]+(?:\s*\.\s*[0-9]+)?)/);
          const price = priceMatch ? `¥${priceMatch[1].replace(/\s+/g, '')}` : '';
          const moq = lines.find((line) => /(每只|≥\d+|起批|起订|\d+(\.\d+)?万?\+?件)/.test(line) && line !== title && !line.includes('商机组货')) || '';
          const shop = lines.find((line) => /(有限公司|公司|商行|经营部|工贸|瓷业|玻璃制品厂)/.test(line) && line !== title && !line.includes('品类店铺') && !line.includes('商机组货')) || '';

          cards.push({ title, href, price, moq, shop });
          if (cards.length >= (options.limit || 20)) break;
        }
        if (cards.length) return cards;
      }
    }

    return null;
  }

  const { nodes, preferredNodes, node } = firstNode();

  switch (action.type) {
    case 'count':
      return nodes.length;
    case 'allTextContents':
      return preferredNodes.map((el) => {
        const text = action.useInnerText ? el.innerText || el.textContent || '' : el.textContent || '';
        return String(text);
      });
    case 'readMainText': {
      const root = bestResultRoot();
      return normalize(root?.innerText || root?.textContent || '');
    }
    case 'extractCards': {
      const siteCards = siteAwareCards(action.options || {});
      if (siteCards && siteCards.length) return siteCards;
      const root = bestResultRoot();
      return collectResultItems(root, action.options || {});
    }
    case 'isVisible':
      return !!node && isVisible(node);
    case 'textContent':
      return node ? node.textContent : null;
    case 'innerText':
      return node ? node.innerText || node.textContent || '' : '';
    case 'getAttribute':
      return node ? node.getAttribute(action.name) : null;
    case 'focus':
      if (!node) throw new Error('No element found');
      node.focus();
      return true;
    case 'click':
      if (!node) throw new Error('No element found');
      node.scrollIntoView({ block: 'center', inline: 'center' });
      node.focus?.();
      node.click();
      return true;
    case 'submitNearest':
      if (!node) throw new Error('No element found');
      {
        const currentValue =
          'value' in node ? String(node.value || '').trim() : normalize(node.textContent || '');
        if (
          location.hostname.includes('1688.com') &&
          (node.getAttribute?.('name') === 'keywords' || node.classList?.contains('ali-search-input')) &&
          currentValue
        ) {
          location.href = `https://s.1688.com/selloffer/offer_search.htm?charset=utf8&keywords=${encodeURIComponent(currentValue)}`;
          return true;
        }
        const form = node.closest('form');
        if (form) {
          if (typeof form.requestSubmit === 'function') form.requestSubmit();
          else if (typeof form.submit === 'function') form.submit();
          return true;
        }
        const containers = [];
        let current = node;
        while (current && current !== document.body && current !== document.documentElement) {
          if (current instanceof Element) containers.push(current);
          current = current.parentElement;
        }
        containers.push(document);

        let button = null;
        for (const container of containers) {
          button =
            container.querySelector('.input-button') ||
            container.querySelector('.input-button-text') ||
            null;
          if (button && isVisible(button)) break;
          button =
            container.querySelector('button[type="submit"]') ||
            container.querySelector('input[type="submit"]') ||
            Array.from(container.querySelectorAll('button, input[type="button"], a, span, div')).find((el) => {
              if (!isVisible(el)) return false;
              const text = normalize(el.innerText || el.textContent || el.value || '');
              return text === '搜索' || text.includes('搜索');
            });
          if (button) break;
        }
        if (button) {
          button.scrollIntoView({ block: 'center', inline: 'center' });
          button.focus?.();
          button.click();
          return true;
        }
      }
      return false;
    case 'fill':
      if (!node) throw new Error('No element found');
      node.scrollIntoView({ block: 'center', inline: 'center' });
      node.focus?.();
      if ('value' in node) node.value = action.value;
      else node.textContent = action.value;
      dispatchInputEvents(node);
      return true;
    case 'type':
      if (!node) throw new Error('No element found');
      node.scrollIntoView({ block: 'center', inline: 'center' });
      node.focus?.();
      if ('value' in node) node.value = String(node.value || '') + action.value;
      else node.textContent = String(node.textContent || '') + action.value;
      dispatchInputEvents(node);
      return true;
    case 'press':
      if (!node) throw new Error('No element found');
      node.focus?.();
      for (const type of ['keydown', 'keypress', 'keyup']) {
        node.dispatchEvent(
          new KeyboardEvent(type, {
            key: action.key,
            code: action.code || action.key,
            keyCode: action.keyCode || 0,
            which: action.keyCode || 0,
            bubbles: true,
          })
        );
      }
      if (action.key === 'Enter' && node.form) {
        if (typeof node.form.requestSubmit === 'function') node.form.requestSubmit();
        else if (typeof node.form.submit === 'function') node.form.submit();
      }
      return true;
    default:
      throw new Error(`Unsupported page action: ${action.type}`);
  }
});

function makeTab(pipe, raw) {
  const tabId = raw.id;

  async function cdp(method, params = {}, timeoutMs = 10000) {
    const payload = {
      ...getTurnMetadata(),
      target: { tabId: Number(tabId) },
      method,
      commandParams: params ?? {},
      timeoutMs,
    };
    for (let attempt = 0; attempt < 3; attempt += 1) {
      await rpc(pipe, 'attach', { ...getTurnMetadata(), tabId: Number(tabId) }, 5000).catch(() => null);
      try {
        return await rpc(pipe, 'executeCdp', payload, timeoutMs + 1000);
      } catch (error) {
        const message = String(error?.message || error);
        if (!(message.includes('Debugger unattached') || message.includes('Debugger is not attached') || message.includes('Detached while handling command'))) {
          throw error;
        }
        if (attempt === 2) throw error;
        await sleep(200);
      }
    }
    throw new Error(`Failed to execute CDP command after retries: ${method}`);
  }

  async function evaluate(expression, timeoutMs = 5000) {
    const result = await cdp('Runtime.evaluate', { expression, returnByValue: true }, timeoutMs);
    return result?.result?.value;
  }

  async function assertNotBlockedPage(timeoutMs = 4000) {
    const signal = await evaluate(
      `(() => {
        const text = (document.body?.innerText || '').slice(0, 1200);
        return { href: location.href, title: document.title || '', text };
      })()`,
      timeoutMs
    ).catch(() => null);
    const blob = `${signal?.href || ''}\n${signal?.title || ''}\n${signal?.text || ''}`;
    if (/_____tmd_____\/punish|验证码拦截|请按住滑块|nocaptcha|punishTextFetch|captcha/i.test(blob)) {
      throw new Error('Blocked by 1688 verification page');
    }
  }

  async function pageAction(strategy, action, timeoutMs = 5000) {
    const expression = `(${PAGE_HELPER_SOURCE})(${JSON.stringify(strategy)}, ${JSON.stringify(action)})`;
    const result = await cdp('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, timeoutMs);
    if (result?.exceptionDetails) {
      const detail =
        result.exceptionDetails?.exception?.description ||
        result.exceptionDetails?.exception?.value ||
        result.exceptionDetails?.text ||
        'Page action failed';
      throw new Error(String(detail));
    }
    if (action.type === 'readMainText' || action.type === 'extractCards') {
      await assertNotBlockedPage(Math.min(timeoutMs, 4000));
    }
    return result?.result?.value;
  }

  async function focusForNativeInput(strategy, timeoutMs = 5000) {
    return pageAction(strategy, { type: 'focus' }, timeoutMs);
  }

  async function insertTextNative(strategy, value, timeoutMs = 5000) {
    await focusForNativeInput(strategy, timeoutMs);
    return cdp('Input.insertText', { text: value }, timeoutMs);
  }

  async function dispatchKeyNative(key, timeoutMs = 5000) {
    const keyMap = {
      Enter: { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 },
      Tab: { key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 },
      Escape: { key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 },
      ArrowDown: { key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40 },
      ArrowUp: { key: 'ArrowUp', code: 'ArrowUp', windowsVirtualKeyCode: 38 },
      Backspace: { key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 },
    };
    const descriptor = keyMap[key] || { key, code: key, windowsVirtualKeyCode: 0 };
    await cdp('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...descriptor }, timeoutMs);
    await cdp('Input.dispatchKeyEvent', { type: 'keyUp', ...descriptor }, timeoutMs);
  }

  async function waitForLoadState(state = 'load', timeoutMs = 10000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const readyState = await evaluate('document.readyState', Math.min(timeoutMs, 3000)).catch(() => null);
      const href = await evaluate('location.href', Math.min(timeoutMs, 3000)).catch(() => '');
      if (typeof href === 'string' && href.includes('1688.com') && href.includes('/selloffer/offer_search.htm')) {
        const hasSearchShell = await evaluate(
          `!!(document.querySelector('.search-tab-section') || document.querySelector('.filter-items') || document.querySelector('.ali-search-container'))`,
          3000
        ).catch(() => false);
        if (hasSearchShell && (readyState === 'interactive' || readyState === 'complete')) return;
      }
      if (state === 'domcontentloaded') {
        if (readyState === 'interactive' || readyState === 'complete') return;
      } else if (readyState === 'complete') {
        if (state === 'networkidle') await sleep(500);
        return;
      }
      await sleep(200);
    }
    throw new Error(`Timed out waiting for load state: ${state}`);
  }

  async function waitForURL(url, timeoutMs = 10000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const current = await evaluate('location.href', Math.min(timeoutMs, 3000)).catch(() => null);
      if (typeof current === 'string' && current === url) return;
      await sleep(200);
    }
    throw new Error(`Timed out waiting for URL: ${url}`);
  }

  async function screenshot(options = {}) {
    const metrics = await cdp('Page.getLayoutMetrics', {}, 5000);
    const scale = await evaluate('window.devicePixelRatio', 3000).catch(() => 1);
    const viewport = metrics?.cssVisualViewport;
    const contentSize = metrics?.cssContentSize || metrics?.contentSize;
    let clip;
    if (options.fullPage && contentSize) {
      clip = { x: 0, y: 0, width: contentSize.width, height: contentSize.height, scale: scale && Number.isFinite(scale) && scale > 0 ? 1 / scale : 1 };
    } else if (options.clip) {
      clip = { x: options.clip.x, y: options.clip.y, width: options.clip.width, height: options.clip.height, scale: scale && Number.isFinite(scale) && scale > 0 ? 1 / scale : 1 };
    } else if (viewport) {
      clip = { x: viewport.pageX, y: viewport.pageY, width: viewport.clientWidth, height: viewport.clientHeight, scale: scale && Number.isFinite(scale) && scale > 0 ? 1 / scale : 1 };
    }
    const result = await cdp('Page.captureScreenshot', { format: 'jpeg', quality: 80, ...(clip ? { clip } : {}) }, 10000);
    if (typeof result?.data !== 'string' || !result.data) throw new Error(`Page.captureScreenshot returned no data for tab ${tabId}.`);
    return makeImage(result.data);
  }

  const playwright = {
    async domSnapshot() {
      const text = await evaluate(
        `(() => {
          const root = document.body || document.documentElement;
          return root ? (root.innerText || "") : "";
        })()`,
        10000
      );
      return typeof text === 'string' ? text : '';
    },
    screenshot,
    async waitForLoadState(options = {}) {
      return waitForLoadState(options.state || 'load', options.timeoutMs || 10000);
    },
    async waitForTimeout(timeoutMs) {
      return sleep(timeoutMs);
    },
    async waitForURL(url, options = {}) {
      return waitForURL(url, options.timeoutMs || 10000);
    },
    async content() {
      return evaluate(`document.documentElement ? document.documentElement.outerHTML : ""`, 10000);
    },
    locator(selector) {
      return makeLocator({ type: 'css', selector });
    },
    getByText(text, options = {}) {
      return makeLocator({ type: 'text', text, exact: !!options.exact });
    },
    getByPlaceholder(text, options = {}) {
      return makeLocator({ type: 'placeholder', text, exact: !!options.exact });
    },
    getByRole(role, options = {}) {
      return makeLocator({ type: 'role', role, name: options.name, exact: !!options.exact });
    },
    getByLabel(text, options = {}) {
      return makeLocator({ type: 'label', text, exact: !!options.exact });
    },
    getByTestId(testId) {
      return makeLocator({ type: 'testId', value: testId });
    },
  };

  function makeLocator(strategy) {
    return {
      async count() {
        return pageAction(strategy, { type: 'count' }, 5000);
      },
      async allTextContents(options = {}) {
        return pageAction(strategy, { type: 'allTextContents', useInnerText: options.useInnerText !== false }, options.timeoutMs || 5000);
      },
      async click(options = {}) {
        return pageAction(strategy, { type: 'click' }, options.timeoutMs || 5000);
      },
      async submit(options = {}) {
        return pageAction(strategy, { type: 'submitNearest' }, options.timeoutMs || 5000);
      },
      async fill(value, options = {}) {
        const timeoutMs = options.timeoutMs || 5000;
        await pageAction(strategy, { type: 'fill', value: '' }, timeoutMs).catch(() => null);
        return insertTextNative(strategy, value, timeoutMs).catch(() => pageAction(strategy, { type: 'fill', value }, timeoutMs));
      },
      async type(value, options = {}) {
        const timeoutMs = options.timeoutMs || 5000;
        return insertTextNative(strategy, value, timeoutMs).catch(() => pageAction(strategy, { type: 'type', value }, timeoutMs));
      },
      async press(value, options = {}) {
        const timeoutMs = options.timeoutMs || 5000;
        return dispatchKeyNative(value, timeoutMs).catch(() => {
          const keyMap = {
            Enter: { key: 'Enter', code: 'Enter', keyCode: 13 },
            Tab: { key: 'Tab', code: 'Tab', keyCode: 9 },
            Escape: { key: 'Escape', code: 'Escape', keyCode: 27 },
            ArrowDown: { key: 'ArrowDown', code: 'ArrowDown', keyCode: 40 },
            ArrowUp: { key: 'ArrowUp', code: 'ArrowUp', keyCode: 38 },
          };
          const descriptor = keyMap[value] || { key: value, code: value, keyCode: 0 };
          return pageAction(strategy, { type: 'press', ...descriptor }, timeoutMs);
        });
      },
      async textContent(options = {}) {
        return pageAction(strategy, { type: 'textContent' }, options.timeoutMs || 5000);
      },
      async innerText(options = {}) {
        return pageAction(strategy, { type: 'innerText' }, options.timeoutMs || 5000);
      },
      async getAttribute(name, options = {}) {
        return pageAction(strategy, { type: 'getAttribute', name }, options.timeoutMs || 5000);
      },
      async isVisible() {
        return pageAction(strategy, { type: 'isVisible' }, 5000);
      },
      first() {
        return makeLocator({ ...strategy, index: 0 });
      },
      nth(index) {
        return makeLocator({ ...strategy, index });
      },
      last() {
        return {
          async count() {
            return pageAction(strategy, { type: 'count' }, 5000);
          },
          async click(options = {}) {
            const texts = await pageAction(strategy, { type: 'allTextContents', useInnerText: true }, options.timeoutMs || 5000);
            const index = Math.max(0, texts.length - 1);
            return makeLocator({ ...strategy, index }).click(options);
          },
          async fill(value, options = {}) {
            const texts = await pageAction(strategy, { type: 'allTextContents', useInnerText: true }, options.timeoutMs || 5000);
            const index = Math.max(0, texts.length - 1);
            return makeLocator({ ...strategy, index }).fill(value, options);
          },
          async type(value, options = {}) {
            const texts = await pageAction(strategy, { type: 'allTextContents', useInnerText: true }, options.timeoutMs || 5000);
            const index = Math.max(0, texts.length - 1);
            return makeLocator({ ...strategy, index }).type(value, options);
          },
          async press(value, options = {}) {
            const texts = await pageAction(strategy, { type: 'allTextContents', useInnerText: true }, options.timeoutMs || 5000);
            const index = Math.max(0, texts.length - 1);
            return makeLocator({ ...strategy, index }).press(value, options);
          },
          async textContent(options = {}) {
            const texts = await pageAction(strategy, { type: 'allTextContents', useInnerText: false }, options.timeoutMs || 5000);
            return texts.at(-1) ?? null;
          },
          async innerText(options = {}) {
            const texts = await pageAction(strategy, { type: 'allTextContents', useInnerText: true }, options.timeoutMs || 5000);
            return texts.at(-1) ?? '';
          },
          async isVisible() {
            const texts = await pageAction(strategy, { type: 'allTextContents', useInnerText: true }, 5000);
            const index = Math.max(0, texts.length - 1);
            return makeLocator({ ...strategy, index }).isVisible();
          },
          locator(selector) {
            return makeLocator({ type: 'css', selector, scope: { ...strategy, index: 0 } });
          },
        };
      },
      async waitFor(options = {}) {
        const state = options.state || 'visible';
        const timeoutMs = options.timeoutMs || 5000;
        const deadline = Date.now() + timeoutMs;
        while (Date.now() < deadline) {
          const count = await pageAction(strategy, { type: 'count' }, 3000).catch(() => 0);
          const visible = await pageAction(strategy, { type: 'isVisible' }, 3000).catch(() => false);
          if (state === 'attached' && count > 0) return;
          if (state === 'detached' && count === 0) return;
          if (state === 'visible' && visible) return;
          if (state === 'hidden' && (!visible || count === 0)) return;
          await sleep(200);
        }
        throw new Error(`Timed out waiting for locator state: ${state}`);
      },
      locator(selector) {
        return makeLocator({ type: 'css', selector, scope: strategy });
      },
      getByText(text, options = {}) {
        return makeLocator({ type: 'text', text, exact: !!options.exact, scope: strategy });
      },
      getByPlaceholder(text, options = {}) {
        return makeLocator({ type: 'placeholder', text, exact: !!options.exact, scope: strategy });
      },
      getByRole(role, options = {}) {
        return makeLocator({ type: 'role', role, name: options.name, exact: !!options.exact, scope: strategy });
      },
      getByLabel(text, options = {}) {
        return makeLocator({ type: 'label', text, exact: !!options.exact, scope: strategy });
      },
      getByTestId(testId) {
        return makeLocator({ type: 'testId', value: testId, scope: strategy });
      },
    };
  }

  return {
    id: tabId,
    title: async () => {
      const result = await cdp('Runtime.evaluate', { expression: 'document.title', returnByValue: true }, 5000);
      return result?.result?.value ?? raw.title;
    },
    url: async () => {
      const result = await cdp('Runtime.evaluate', { expression: 'location.href', returnByValue: true }, 5000);
      return result?.result?.value ?? raw.url;
    },
    attach: async () => rpc(pipe, 'attach', { ...getTurnMetadata(), tabId: Number(tabId) }, 5000),
    detach: async () => rpc(pipe, 'detach', { ...getTurnMetadata(), tabId: Number(tabId) }, 5000),
    cdp,
    playwright,
    goto: async (url) => {
      const normalizedUrl = normalizeTargetUrl(url);
      await rpc(pipe, 'attach', { ...getTurnMetadata(), tabId: Number(tabId) }, 5000).catch(() => null);
      return cdp('Page.navigate', { url: normalizedUrl }, 10000);
    },
    goto1688Search: async (keyword) => {
      if (typeof keyword !== 'string' || !keyword.trim()) throw new Error('goto1688Search requires a non-empty keyword');
      await rpc(pipe, 'attach', { ...getTurnMetadata(), tabId: Number(tabId) }, 5000).catch(() => null);
      return cdp('Page.navigate', { url: build1688SearchUrl(keyword.trim()) }, 10000);
    },
    gotoAmazonSearch: async (keyword, marketplace = 'de') => {
      if (typeof keyword !== 'string' || !keyword.trim()) throw new Error('gotoAmazonSearch requires a non-empty keyword');
      await rpc(pipe, 'attach', { ...getTurnMetadata(), tabId: Number(tabId) }, 5000).catch(() => null);
      return cdp('Page.navigate', { url: buildAmazonSearchUrl(keyword.trim(), marketplace) }, 10000);
    },
    back: async () => {
      const history = await cdp('Page.getNavigationHistory', {}, 5000);
      const entry = history?.entries?.[history.currentIndex - 1];
      if (!entry) throw new Error('Cannot navigate back: no previous page in history.');
      await cdp('Page.navigateToHistoryEntry', { entryId: entry.id }, 10000);
      await waitForLoadState('load', 10000);
    },
    forward: async () => {
      const history = await cdp('Page.getNavigationHistory', {}, 5000);
      const entry = history?.entries?.[history.currentIndex + 1];
      if (!entry) throw new Error('Cannot navigate forward: no next page in history.');
      await cdp('Page.navigateToHistoryEntry', { entryId: entry.id }, 10000);
      await waitForLoadState('load', 10000);
    },
    reload: async () => {
      await cdp('Page.reload', {}, 10000);
      await waitForLoadState('load', 10000);
    },
    readText: async (timeoutMs = 10000) => {
      await assertNotBlockedPage(Math.min(timeoutMs, 4000));
      return evaluate(
        `(() => {
          const root = document.body || document.documentElement;
          return root ? (root.innerText || root.textContent || "") : "";
        })()`,
        timeoutMs
      );
    },
    readHtml: async (timeoutMs = 10000) => {
      await assertNotBlockedPage(Math.min(timeoutMs, 4000));
      return evaluate(`document.documentElement ? document.documentElement.outerHTML : ""`, timeoutMs);
    },
    queryAllText: async (selector, options = {}) => {
      return pageAction({ type: 'css', selector }, { type: 'allTextContents', useInnerText: options.useInnerText !== false }, options.timeoutMs || 5000);
    },
    readMainText: async (timeoutMs = 10000) => {
      return pageAction({ type: 'css', selector: 'body' }, { type: 'readMainText' }, timeoutMs);
    },
    extractCards: async (options = {}) => {
      return pageAction({ type: 'css', selector: 'body' }, { type: 'extractCards', options }, options.timeoutMs || 8000);
    },
    collectProductSources: async (keyword, options = {}) => {
      if (typeof keyword !== 'string' || !keyword.trim()) throw new Error('collectProductSources requires a non-empty keyword');
      const marketplace = options.amazonMarketplace || 'de';
      const amazonTimeoutMs = options.amazonTimeoutMs || 8000;
      const a1688TimeoutMs = options.a1688TimeoutMs || 8000;
      const limit = options.limit || 10;
      const originalUrl = await (async () => {
        try {
          return await evaluate('location.href', 3000);
        } catch {
          return null;
        }
      })();

      await cdp('Page.navigate', { url: buildAmazonSearchUrl(keyword.trim(), marketplace) }, 10000);
      await waitForLoadState('load', 12000);
      await sleep(2000);
      const amazon = {
        title: await evaluate('document.title', 4000).catch(() => ''),
        url: await evaluate('location.href', 4000).catch(() => ''),
        cards: await pageAction({ type: 'css', selector: 'body' }, { type: 'extractCards', options: { limit } }, amazonTimeoutMs),
      };

      await cdp('Page.navigate', { url: build1688SearchUrl(keyword.trim()) }, 10000);
      await sleep(3500);
      const a1688 = {
        title: await evaluate('document.title', 4000).catch(() => ''),
        url: await evaluate('location.href', 4000).catch(() => ''),
        cards: await pageAction({ type: 'css', selector: 'body' }, { type: 'extractCards', options: { limit } }, a1688TimeoutMs),
      };

      if (options.restoreOriginalUrl && originalUrl) {
        await cdp('Page.navigate', { url: originalUrl }, 10000).catch(() => null);
      }

      return { keyword: keyword.trim(), amazon, a1688 };
    },
    close: async () =>
      rpc(
        pipe,
        'executeUnhandledCommand',
        { ...getTurnMetadata(), type: 'close_tab', browser_id: 'extension', tab_id: String(tabId) },
        5000
      ),
  };
}

function makeBrowser(pipe, info) {
  return {
    browserId: 'extension',
    info,
    async nameSession(name) {
      return rpc(pipe, 'nameSession', { ...getTurnMetadata(), name }, 3000);
    },
    user: {
      async openTabs() {
        return rpc(pipe, 'getUserTabs', getTurnMetadata(), 5000);
      },
      async claimTab(tab) {
        const id = typeof tab === 'object' ? tab.id : tab;
        const raw = await rpc(pipe, 'claimUserTab', { ...getTurnMetadata(), tabId: Number(id) }, 5000);
        return makeTab(pipe, raw);
      },
    },
    tabs: {
      async list() {
        return rpc(pipe, 'getTabs', getTurnMetadata(), 5000);
      },
      async get(id) {
        const userTabs = await rpc(pipe, 'getUserTabs', getTurnMetadata(), 5000).catch(() => []);
        const userRaw = userTabs.find((tab) => String(tab.id) === String(id));
        if (userRaw) {
          const claimed = await rpc(pipe, 'claimUserTab', { ...getTurnMetadata(), tabId: Number(id) }, 5000).catch(() => null);
          if (claimed?.id != null) return makeTab(pipe, claimed);
        }

        const tabs = await rpc(pipe, 'getTabs', getTurnMetadata(), 5000);
        const raw = tabs.find((tab) => String(tab.id) === String(id));
        if (raw) return makeTab(pipe, raw);

        throw new Error('Tab not found: ' + id);
      },
      async selected() {
        const selected = await rpc(pipe, 'selectedTab', getTurnMetadata(), 5000);
        return selected?.id == null ? undefined : makeTab(pipe, selected);
      },
      async new() {
        const selected = await rpc(pipe, 'selectedTab', getTurnMetadata(), 5000).catch(() => null);
        if (selected?.id != null && isBlankLikeUrl(selected.url)) {
          return makeTab(pipe, selected);
        }
        return makeTab(pipe, await rpc(pipe, 'createTab', getTurnMetadata(), 5000));
      },
      async finalize(options = {}) {
        const keep = (options.keep || []).map((item) => ({
          tabId: Number(typeof item === 'string' ? item : item.tab?.id ?? item.tabId ?? item.id ?? item.tab ?? item),
          status: item.status,
        }));
        return rpc(pipe, 'finalizeTabs', { ...getTurnMetadata(), keep }, 5000);
      },
    },
    async _rpc(method, params = {}, timeoutMs) {
      return rpc(pipe, method, { ...getTurnMetadata(), ...params }, timeoutMs);
    },
  };
}

export async function setupAtlasRuntime({ globals }) {
  const { found, failures } = await discover();
  const extension = found.find((item) => item.info?.type === 'extension');
  if (!extension) throw new Error('No responsive Chrome extension pipe. Failures: ' + JSON.stringify(failures));
  const browser = makeBrowser(extension.pipe, extension.info);
  globals.browser = browser;
  globals.agent = {
    browsers: {
      async list() {
        return found.map((item) => ({
          id: item.info.type,
          name: item.info.name,
          type: item.info.type,
          metadata: item.info.metadata,
        }));
      },
      async get(id) {
        if (id === 'extension' || id === 'chrome') return browser;
        throw new Error('Unsupported browser id: ' + id);
      },
    },
  };
  globals.display = async (image) => {
    if (!image) return;
    const dataUrl =
      typeof image?.toDataUrl === 'function'
        ? image.toDataUrl()
        : typeof image === 'string'
          ? image
          : typeof image?.toBase64 === 'function'
            ? `data:${image.mimeType || 'image/jpeg'};base64,${image.toBase64()}`
            : null;
    if (dataUrl && globalThis.nodeRepl?.emitImage) {
      await globalThis.nodeRepl.emitImage(dataUrl);
    }
  };
  globals.__codexDirectBrowserDiagnostics = { found, failures };
}
