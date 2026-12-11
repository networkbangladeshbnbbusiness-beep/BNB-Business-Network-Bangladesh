import React, { useEffect } from 'react';
import { useLanguage } from '../lib/LanguageContext';
import { toEnglishDigits } from '../lib/i18n';
import { translateBnbText } from '../lib/bnbTranslator';

interface TextRecord {
  original: string;
  lastWritten: string;
}

type AttrRecordMap = Record<string, TextRecord>;

const SKIP_TAGS = new Set([
  'SCRIPT',
  'STYLE',
  'NOSCRIPT',
  'CODE',
  'PRE',
  'SVG',
  'TEXTAREA',
  'TEMPLATE',
  'IFRAME',
  'CANVAS',
  'VIDEO',
  'AUDIO',
]);

const TRANSLATABLE_ATTRS = ['placeholder', 'title', 'aria-label'] as const;
const BANGLA_SCRIPT_OR_DIGIT_REGEX = /[\u0980-\u09FF]/;
const BANGLA_DIGIT_REGEX = /[০-৯]/;

const textRecords = new WeakMap<Text, TextRecord>();
const attrRecords = new WeakMap<Element, AttrRecordMap>();

function shouldSkipElement(el: Element | null): boolean {
  let curr: Element | null = el;
  while (curr) {
    if (SKIP_TAGS.has(curr.tagName)) return true;
    if (curr.getAttribute('data-no-translate') === 'true') return true;
    if (curr instanceof HTMLElement && curr.isContentEditable) return true;
    curr = curr.parentElement;
  }
  return false;
}

function shouldSkipTextNode(node: Text): boolean {
  const parent = node.parentElement;
  if (!parent) return true;
  // Never rewrite text nodes inside <option> only if marked data-no-translate; options themselves are safe to translate
  return shouldSkipElement(parent);
}

function computeTargetValue(original: string, lang: 'bn' | 'en'): string {
  if (!original) return original;
  if (lang === 'bn') {
    // Always guarantee English numerals (0-9) even in Bangla mode
    if (!BANGLA_DIGIT_REGEX.test(original)) return original;
    return toEnglishDigits(original);
  }
  // English mode: translate Bangla script and enforce 0-9 numerals
  if (!BANGLA_SCRIPT_OR_DIGIT_REGEX.test(original)) return original;
  return translateBnbText(original, 'en');
}

function processTextNode(node: Text, lang: 'bn' | 'en'): void {
  const currentVal = node.nodeValue;
  if (!currentVal || !currentVal.trim()) return;
  if (shouldSkipTextNode(node)) return;

  let rec = textRecords.get(node);
  if (!rec) {
    // First observation of this text node
    rec = { original: currentVal, lastWritten: currentVal };
    textRecords.set(node, rec);
  } else if (currentVal !== rec.lastWritten) {
    // React or app code updated the text node directly — capture new source text
    rec.original = currentVal;
    rec.lastWritten = currentVal;
  }

  const nextVal = computeTargetValue(rec.original, lang);
  if (nextVal !== currentVal) {
    rec.lastWritten = nextVal;
    node.nodeValue = nextVal;
  }
}

function processElementAttributes(el: Element, lang: 'bn' | 'en'): void {
  if (shouldSkipElement(el)) return;

  for (const attr of TRANSLATABLE_ATTRS) {
    if (!el.hasAttribute(attr)) continue;
    const currentVal = el.getAttribute(attr);
    if (!currentVal || !currentVal.trim()) continue;

    let map = attrRecords.get(el);
    if (!map) {
      map = {};
      attrRecords.set(el, map);
    }

    let rec = map[attr];
    if (!rec) {
      rec = { original: currentVal, lastWritten: currentVal };
      map[attr] = rec;
    } else if (currentVal !== rec.lastWritten) {
      rec.original = currentVal;
      rec.lastWritten = currentVal;
    }

    const nextVal = computeTargetValue(rec.original, lang);
    if (nextVal !== currentVal) {
      rec.lastWritten = nextVal;
      el.setAttribute(attr, nextVal);
    }
  }
}

function walkSubtree(root: Node, lang: 'bn' | 'en'): void {
  if (root.nodeType === Node.TEXT_NODE) {
    processTextNode(root as Text, lang);
    return;
  }

  if (root.nodeType === Node.ELEMENT_NODE) {
    const el = root as Element;
    if (shouldSkipElement(el)) return;
    processElementAttributes(el, lang);
  }

  const walker = document.createTreeWalker(
    root,
    NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT
  );

  let current = walker.nextNode();
  while (current) {
    if (current.nodeType === Node.TEXT_NODE) {
      processTextNode(current as Text, lang);
    } else if (current.nodeType === Node.ELEMENT_NODE) {
      processElementAttributes(current as Element, lang);
    }
    current = walker.nextNode();
  }
}

/**
 * React-safe global DOM synchronizer for BNB App language & English numerals (0-9).
 * - Never inserts/removes DOM nodes (only updates Text.nodeValue and safe attributes in place).
 * - Preserves original text per node in a WeakMap so switching bn <-> en is instant and lossless.
 * - Detects React re-renders by comparing node.nodeValue against lastWritten.
 * - Enforces English numerals (0-9) globally in BOTH Bangla and English modes.
 */
export const GlobalLanguageSync: React.FC = () => {
  const { lang } = useLanguage();

  useEffect(() => {
    const root = document.getElementById('root') || document.body;
    if (!root) return;

    // Update HTML lang and document title
    document.documentElement.lang = lang === 'en' ? 'en' : 'bn';
    const isAdminRoute = window.location.pathname.startsWith('/admin');
    if (isAdminRoute) {
      document.title =
        lang === 'en'
          ? 'BNB Admin Panel — Business Network Bangladesh'
          : 'BNB অ্যাডমিন প্যানেল — Business Network Bangladesh';
    } else {
      document.title = 'BNB – Business Network Bangladesh';
    }

    let isApplying = false;
    let rafId: number | null = null;
    const pendingNodes = new Set<Node>();

    const flushPending = () => {
      rafId = null;
      if (isApplying) return;
      isApplying = true;
      try {
        if (pendingNodes.size > 40) {
          // Large batch: single clean sweep over root is faster than many overlapping walks
          pendingNodes.clear();
          walkSubtree(root, lang);
        } else {
          const snapshot = Array.from(pendingNodes);
          pendingNodes.clear();
          for (const node of snapshot) {
            if (node.isConnected) {
              walkSubtree(node, lang);
            }
          }
        }
      } finally {
        isApplying = false;
      }
    };

    const scheduleFlush = () => {
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(flushPending);
    };

    // Immediate full pass for current language
    isApplying = true;
    try {
      walkSubtree(root, lang);
    } finally {
      isApplying = false;
    }

    // Observe all dynamic React mounts, modals, portals, Firestore updates, and attribute changes
    const observer = new MutationObserver((mutations) => {
      if (isApplying) return;
      for (const m of mutations) {
        if (m.type === 'characterData') {
          pendingNodes.add(m.target);
        } else if (m.type === 'attributes') {
          pendingNodes.add(m.target);
        } else if (m.type === 'childList') {
          for (let i = 0; i < m.addedNodes.length; i++) {
            pendingNodes.add(m.addedNodes[i]);
          }
        }
      }
      if (pendingNodes.size > 0) {
        scheduleFlush();
      }
    });

    observer.observe(root, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
      attributeFilter: ['placeholder', 'title', 'aria-label'],
    });

    // Also catch React portals rendered directly on document.body (outside #root)
    let bodyObserver: MutationObserver | null = null;
    if (root !== document.body && document.body) {
      // Sweep any existing sibling portals on body
      for (const child of Array.from(document.body.children)) {
        if (child !== root && !SKIP_TAGS.has(child.tagName)) {
          walkSubtree(child, lang);
        }
      }
      bodyObserver = new MutationObserver((mutations) => {
        if (isApplying) return;
        for (const m of mutations) {
          if (m.type === 'childList') {
            for (let i = 0; i < m.addedNodes.length; i++) {
              const added = m.addedNodes[i];
              if (added !== root) pendingNodes.add(added);
            }
          }
        }
        if (pendingNodes.size > 0) {
          scheduleFlush();
        }
      });
      bodyObserver.observe(document.body, { childList: true });
    }

    return () => {
      observer.disconnect();
      if (bodyObserver) bodyObserver.disconnect();
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
      }
    };
  }, [lang]);

  return null;
};
