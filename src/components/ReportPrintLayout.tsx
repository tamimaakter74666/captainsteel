import { useEffect, useState } from 'react';
import {
  Download,
  Eraser,
  FileText,
  MessageSquareText,
  Printer,
  X,
} from 'lucide-react';
import type { PortalLang } from '../types/portal.ts';
import { t } from '../lib/i18n.ts';

const MOBILE_PRINT_EVENT = 'captain-mobile-print-modal';

interface PrintTriggerDetail {
  lang: PortalLang;
  title: string;
}

export function openMobilePrintModal(detail: PrintTriggerDetail) {
  window.dispatchEvent(new CustomEvent<PrintTriggerDetail>(MOBILE_PRINT_EVENT, { detail }));
}

export function triggerReportPrint(detail: PrintTriggerDetail) {
  let beforePrintFired = false;
  const onBeforePrint = () => {
    beforePrintFired = true;
  };
  window.addEventListener('beforeprint', onBeforePrint, { once: true });

  const start = Date.now();
  try {
    window.print();
  } catch {
    // Blocked by sandboxed iframe / mobile WebView
  }
  const elapsed = Date.now() - start;

  // On desktop browsers, window.print() usually blocks JS (elapsed > 250ms) and/or fires beforeprint.
  // On mobile WebViews or iframes where print is blocked/ignored, it returns immediately without beforeprint.
  if (beforePrintFired || elapsed > 250) {
    window.removeEventListener('beforeprint', onBeforePrint);
    return;
  }

  window.setTimeout(() => {
    window.removeEventListener('beforeprint', onBeforePrint);
    const isPrinting = window.matchMedia?.('print')?.matches ?? false;
    if (!beforePrintFired && !isPrinting) {
      openMobilePrintModal(detail);
    }
  }, 450);
}

function collectActiveCssText(): string {
  const chunks: string[] = [];
  for (let i = 0; i < document.styleSheets.length; i += 1) {
    const sheet = document.styleSheets[i];
    try {
      const rules = sheet.cssRules;
      if (!rules) continue;
      for (let j = 0; j < rules.length; j += 1) {
        chunks.push(rules[j].cssText);
      }
    } catch {
      // Cross-origin stylesheet (e.g. Google Fonts); preserved via <link> in standalone HTML
    }
  }
  return chunks.join('\n');
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function buildStandaloneA4Html(title: string, lang: PortalLang): string {
  const mainEl = document.querySelector('main');
  if (!mainEl) return '';

  const clone = mainEl.cloneNode(true) as HTMLElement;

  // Remove interactive/screen-only nodes
  clone.querySelectorAll('.no-print').forEach((node) => node.remove());

  // Reveal print-only sections (letterhead, print comments, signatures) & mobile-hidden report sections
  clone
    .querySelectorAll('.hidden, .print\\:block, .print\\:grid, .print-only, .print-show, .print-show-grid')
    .forEach((el) => {
      const cls = el.className;
      if (typeof cls !== 'string') return;
      if (
        cls.includes('print:block') ||
        cls.includes('print:grid') ||
        cls.includes('print-only') ||
        cls.includes('print-show') ||
        cls.includes('print-show-grid')
      ) {
        el.classList.remove('hidden');
      }
    });

  // Reveal responsive table columns that were hidden on small screens
  clone.querySelectorAll('table th, table td').forEach((cell) => {
    cell.classList.remove('hidden');
  });
  clone.querySelectorAll('table .hidden.sm\\:inline, table .hidden.md\\:inline').forEach((span) => {
    span.classList.remove('hidden');
  });
  clone.querySelectorAll('table .sm\\:hidden, table .md\\:hidden').forEach((span) => {
    span.remove();
  });

  // Expand any scrollable containers
  clone
    .querySelectorAll('.overflow-x-auto, .overflow-y-auto, .custom-scrollbar, .print-expand')
    .forEach((box) => {
      (box as HTMLElement).style.maxHeight = 'none';
      (box as HTMLElement).style.overflow = 'visible';
    });

  const activeCss = collectActiveCssText();
  const safeTitle = escapeHtml(title);
  const printBtnLabel = escapeHtml(t(lang, 'Print / Save as PDF', 'প্রিন্ট / PDF সেভ করুন'));
  const helperNote = escapeHtml(
    t(
      lang,
      'Captain Steel A4 Printable Report — Tap the Print button or use your browser menu → Share / Print → Save as PDF.',
      'ক্যাপ্টেন স্টিল A4 প্রিন্ট রিপোর্ট — প্রিন্ট বাটনে চাপুন অথবা ব্রাউজার মেনু থেকে Print / Save as PDF নির্বাচন করুন।',
    ),
  );

  return `<!doctype html>
<html lang="${lang === 'bn' ? 'bn' : 'en'}">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${safeTitle} — Captain Steel</title>
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;600;700&family=Hind+Siliguri:wght@400;500;600;700&family=IBM+Plex+Mono:wght@400;500;600&family=Plus+Jakarta+Sans:wght@600;700&display=swap" rel="stylesheet" />
  <style>
${activeCss}
    body {
      background: #ffffff !important;
      color: #0f172a !important;
      margin: 0;
      padding: 0;
    }
    .a4-toolbar {
      position: sticky;
      top: 0;
      z-index: 50;
      background: #0f172a;
      color: #ffffff;
      padding: 10px 16px;
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      font-family: "DM Sans", "Hind Siliguri", system-ui, sans-serif;
      font-size: 12px;
    }
    .a4-toolbar button {
      background: #f59e0b;
      color: #0f172a;
      border: none;
      border-radius: 6px;
      padding: 8px 14px;
      font-weight: 700;
      font-size: 12px;
      cursor: pointer;
    }
    .a4-sheet {
      max-width: 1040px;
      margin: 16px auto;
      padding: 16px;
      background: #ffffff;
    }
    .a4-sheet .hidden.print\\:block,
    .a4-sheet .print-only,
    .a4-sheet .print-show {
      display: block !important;
    }
    .a4-sheet .print\\:grid,
    .a4-sheet .print-show-grid {
      display: grid !important;
    }
    .a4-sheet .recharts-responsive-container {
      min-width: 640px !important;
    }
    @media print {
      .a4-toolbar { display: none !important; }
      .a4-sheet { max-width: 100%; margin: 0; padding: 0; }
    }
  </style>
</head>
<body>
  <div class="a4-toolbar no-print">
    <span>${helperNote}</span>
    <button type="button" onclick="window.print()">${printBtnLabel}</button>
  </div>
  <div class="a4-sheet">
    ${clone.innerHTML}
  </div>
</body>
</html>`;
}

export function downloadPrintableA4Html(title: string, lang: PortalLang) {
  const html = buildStandaloneA4Html(title, lang);
  if (!html) return;
  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/gi, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40);
  const today = new Date().toISOString().slice(0, 10);
  const a = document.createElement('a');
  a.href = url;
  a.download = `captain_steel_${slug || 'report'}_${today}.html`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export function tryIframePrint(title: string, lang: PortalLang): boolean {
  const html = buildStandaloneA4Html(title, lang);
  if (!html) return false;
  try {
    const iframe = document.createElement('iframe');
    iframe.style.position = 'fixed';
    iframe.style.right = '0';
    iframe.style.bottom = '0';
    iframe.style.width = '1040px';
    iframe.style.height = '1px';
    iframe.style.opacity = '0';
    iframe.style.pointerEvents = 'none';
    iframe.style.border = '0';
    document.body.appendChild(iframe);

    const doc = iframe.contentWindow?.document;
    if (!doc || !iframe.contentWindow) {
      document.body.removeChild(iframe);
      return false;
    }

    doc.open();
    doc.write(html);
    doc.close();

    window.setTimeout(() => {
      try {
        iframe.contentWindow?.focus();
        iframe.contentWindow?.print();
      } catch {
        // ignore
      } finally {
        window.setTimeout(() => {
          if (iframe.parentNode) {
            iframe.parentNode.removeChild(iframe);
          }
        }, 1500);
      }
    }, 250);

    return true;
  } catch {
    return false;
  }
}

export function MobilePrintModal() {
  const [openState, setOpenState] = useState<PrintTriggerDetail | null>(null);
  const [downloaded, setDownloaded] = useState(false);

  useEffect(() => {
    const handler = (ev: Event) => {
      const custom = ev as CustomEvent<PrintTriggerDetail>;
      if (custom.detail) {
        setDownloaded(false);
        setOpenState(custom.detail);
      }
    };
    window.addEventListener(MOBILE_PRINT_EVENT, handler);
    return () => window.removeEventListener(MOBILE_PRINT_EVENT, handler);
  }, []);

  if (!openState) return null;
  const { lang, title } = openState;

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/60 flex items-end sm:items-center justify-center p-0 sm:p-4 no-print"
      role="dialog"
      aria-modal="true"
      aria-label={t(lang, 'Print & Save Report', 'রিপোর্ট প্রিন্ট ও সেভ')}
    >
      <div className="bg-white border border-slate-200 rounded-t-2xl sm:rounded-xl w-full max-w-md shadow-xl overflow-hidden">
        <div className="px-5 py-3.5 bg-slate-950 text-white flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <Printer className="w-4 h-4 text-amber-400 shrink-0" />
            <h2 className="text-sm font-bold truncate">
              {t(lang, 'Print / Save A4 Report', 'রিপোর্ট প্রিন্ট / A4 সেভ করুন')}
            </h2>
          </div>
          <button
            type="button"
            onClick={() => setOpenState(null)}
            className="p-1 text-slate-300 hover:text-white cursor-pointer"
            aria-label="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          <div className="text-xs text-slate-600 leading-relaxed space-y-1.5">
            <p className="font-semibold text-slate-900">{title}</p>
            <p>
              {t(
                lang,
                'Your mobile browser or preview view blocked the automatic print popup. Use one of the options below:',
                'মোবাইল ব্রাউজার বা প্রিভিউ ভিউ সরাসরি প্রিন্ট পপ-আপ ব্লক করেছে। নিচের যেকোনো একটি অপশন ব্যবহার করুন:',
              )}
            </p>
          </div>

          <div className="space-y-2.5">
            <button
              type="button"
              onClick={() => {
                downloadPrintableA4Html(title, lang);
                setDownloaded(true);
              }}
              className="w-full py-2.5 px-4 rounded-lg text-xs font-bold bg-amber-500 hover:bg-amber-400 text-slate-950 flex items-center justify-center gap-2 cursor-pointer transition-colors"
            >
              <Download className="w-4 h-4 shrink-0" />
              <span>
                {t(
                  lang,
                  'Download Printable A4 Sheet (.html)',
                  'প্রিন্টযোগ্য A4 শিট ডাউনলোড করুন (.html)',
                )}
              </span>
            </button>

            <button
              type="button"
              onClick={() => {
                const ok = tryIframePrint(title, lang);
                if (!ok) {
                  try {
                    window.print();
                  } catch {
                    // ignore
                  }
                }
              }}
              className="w-full py-2.5 px-4 rounded-lg text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-white flex items-center justify-center gap-2 cursor-pointer transition-colors"
            >
              <Printer className="w-4 h-4 text-amber-400 shrink-0" />
              <span>{t(lang, 'Retry Print Sheet', 'আবার প্রিন্ট চেষ্টা করুন')}</span>
            </button>
          </div>

          {downloaded && (
            <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 leading-relaxed">
              {t(
                lang,
                'A4 report file downloaded. Open it in Chrome or Safari on your phone and tap "Print / Save as PDF" at the top.',
                'A4 রিপোর্ট ফাইলটি ডাউনলোড হয়েছে। ফোনের Chrome বা Safari ব্রাউজারে ফাইলটি খুলে উপরের "Print / Save as PDF" বাটনে চাপুন।',
              )}
            </div>
          )}

          <div className="pt-2 border-t border-slate-100 text-[11px] text-slate-500 flex items-center justify-between gap-2">
            <span>
              {t(
                lang,
                'Includes company letterhead, full tables, your typed comments & signature lines.',
                'কোম্পানির লেটারহেড, সম্পূর্ণ টেবিল, আপনার মন্তব্য ও স্বাক্ষরের জায়গা অন্তর্ভুক্ত থাকবে।',
              )}
            </span>
            <button
              type="button"
              onClick={() => setOpenState(null)}
              className="font-semibold text-slate-700 hover:text-slate-900 shrink-0 cursor-pointer"
            >
              {t(lang, 'Close', 'বন্ধ করুন')}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

interface ReportPrintHeaderProps {
  lang: PortalLang;
  reportTitle: string;
  reportSubtitle?: string;
  scopeLabel: string;
  preparedBy?: string;
  metaItems?: Array<{ label: string; value: string }>;
}

export function ReportPrintHeader({
  lang,
  reportTitle,
  reportSubtitle,
  scopeLabel,
  preparedBy,
  metaItems = [],
}: ReportPrintHeaderProps) {
  const printedAt = new Date().toLocaleString(lang === 'bn' ? 'bn-BD' : 'en-GB', {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });

  return (
    <div className="hidden print:block print-only mb-4 pb-3 border-b-2 border-slate-900 text-slate-900">
      <div className="flex items-start justify-between gap-6">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-md bg-slate-900 text-amber-400 font-extrabold text-sm flex items-center justify-center shrink-0 border border-slate-900">
            CS
          </div>
          <div>
            <div className="text-base font-extrabold tracking-tight text-slate-950 uppercase">
              {t(
                lang,
                'Captain Steel & Re-Rolling Mills Ltd.',
                'ক্যাপ্টেন স্টিল অ্যান্ড রি-রোলিং মিলস লিঃ',
              )}
            </div>
            <div className="text-sm font-bold text-slate-800 mt-0.5">{reportTitle}</div>
            {reportSubtitle && (
              <div className="text-[11px] text-slate-600 mt-0.5">{reportSubtitle}</div>
            )}
          </div>
        </div>

        <div className="text-right text-[11px] text-slate-700 tabular-nums space-y-0.5 shrink-0">
          <div>
            <span className="font-semibold text-slate-900">
              {t(lang, 'Period / Scope:', 'সময় / পরিধি:')}
            </span>{' '}
            {scopeLabel}
          </div>
          <div>
            <span className="font-semibold text-slate-900">
              {t(lang, 'Printed:', 'প্রিন্টের সময়:')}
            </span>{' '}
            <span className="font-mono">{printedAt}</span>
          </div>
          {preparedBy && (
            <div>
              <span className="font-semibold text-slate-900">
                {t(lang, 'Prepared By:', 'প্রস্তুতকারী:')}
              </span>{' '}
              {preparedBy}
            </div>
          )}
        </div>
      </div>

      {metaItems.length > 0 && (
        <div className="mt-2.5 pt-2 border-t border-slate-300 flex flex-wrap items-center gap-x-5 gap-y-1 text-[11px] text-slate-700 tabular-nums">
          {metaItems.map((item) => (
            <div key={item.label}>
              <span className="text-slate-500">{item.label}:</span>{' '}
              <span className="font-mono font-semibold text-slate-900">{item.value}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

interface ReportCommentsSectionProps {
  lang: PortalLang;
  storageKey: string;
  preparedBy?: string;
  reportTitle: string;
  defaultNote?: string;
  onPrint?: () => void;
}

const COMMENT_PREFIX = 'captain_report_comment_v1_';

export function ReportCommentsSection({
  lang,
  storageKey,
  preparedBy,
  reportTitle,
  defaultNote = '',
  onPrint,
}: ReportCommentsSectionProps) {
  const fullKey = `${COMMENT_PREFIX}${storageKey}`;

  const [comment, setComment] = useState<string>(() => {
    try {
      const saved = window.localStorage.getItem(fullKey);
      return saved !== null ? saved : defaultNote;
    } catch {
      return defaultNote;
    }
  });

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(fullKey);
      setComment(saved !== null ? saved : defaultNote);
    } catch {
      setComment(defaultNote);
    }
  }, [fullKey, defaultNote]);

  const handleChange = (val: string) => {
    setComment(val);
    try {
      if (val.trim() === '' && defaultNote === '') {
        window.localStorage.removeItem(fullKey);
      } else {
        window.localStorage.setItem(fullKey, val);
      }
    } catch {
      // ignore storage quota/security errors
    }
  };

  const handleClear = () => {
    setComment('');
    try {
      window.localStorage.removeItem(fullKey);
    } catch {
      // ignore
    }
  };

  const handlePrintClick = () => {
    if (onPrint) {
      onPrint();
    } else {
      triggerReportPrint({ lang, title: reportTitle });
    }
  };

  const hasTypedComment = comment.trim().length > 0;

  return (
    <section className="bg-white border border-slate-200 rounded-xl overflow-hidden print-avoid-break print:rounded-none print:border-slate-300">
      {/* Header bar */}
      <div className="px-4 sm:px-6 py-3 bg-slate-50/70 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 print:bg-slate-100 print:py-2">
        <div className="flex items-center gap-2">
          <MessageSquareText className="w-4 h-4 text-slate-600 no-print" />
          <div>
            <h3 className="text-xs sm:text-sm font-bold text-slate-900">
              {t(lang, 'Report Comments & Remarks', 'রিপোর্ট মন্তব্য ও পর্যবেক্ষণ')}
            </h3>
            <p className="text-[11px] text-slate-500 no-print">
              {t(
                lang,
                'Type notes before printing, or leave blank for handwritten remarks on paper.',
                'প্রিন্টের আগে এখানে মন্তব্য লিখুন, অথবা প্রিন্ট কপিতে হাতে লেখার জন্য খালি রাখুন।',
              )}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 no-print">
          {hasTypedComment && (
            <button
              type="button"
              onClick={handleClear}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-100 border border-slate-200 transition-colors cursor-pointer whitespace-nowrap"
            >
              <Eraser className="w-3.5 h-3.5" />
              <span>{t(lang, 'Clear', 'মুছুন')}</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => openMobilePrintModal({ lang, title: reportTitle })}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-white hover:bg-slate-50 text-slate-700 border border-slate-300 transition-colors cursor-pointer whitespace-nowrap"
            title={t(lang, 'Download printable A4 sheet', 'A4 প্রিন্ট ফাইল ডাউনলোড করুন')}
          >
            <FileText className="w-3.5 h-3.5" />
            <span>{t(lang, 'Save A4', 'A4 সেভ')}</span>
          </button>
          <button
            type="button"
            onClick={handlePrintClick}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-white transition-colors cursor-pointer whitespace-nowrap"
          >
            <Printer className="w-3.5 h-3.5 text-amber-400" />
            <span>{t(lang, 'Print Report', 'রিপোর্ট প্রিন্ট করুন')}</span>
          </button>
        </div>
      </div>

      {/* Screen interactive textarea */}
      <div className="p-4 sm:p-6 no-print">
        <textarea
          rows={3}
          value={comment}
          onChange={(e) => handleChange(e.target.value)}
          placeholder={t(
            lang,
            `Add comments, operational notes, downtime explanation, or management instructions for ${reportTitle}...`,
            `${reportTitle}-এর জন্য মন্তব্য, অপারেশনাল নোট, ডাউনটাইমের কারণ বা ম্যানেজমেন্ট নির্দেশনা লিখুন...`,
          )}
          className="w-full px-3.5 py-2.5 text-xs sm:text-sm text-slate-900 bg-slate-50/60 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-500 focus:bg-white placeholder:text-slate-400 resize-y"
        />
      </div>

      {/* Print-ready comments & signature block */}
      <div className="hidden print:block print-only px-5 py-4 space-y-5">
        {/* Typed comment + blank lined space for handwritten notes */}
        <div>
          {hasTypedComment && (
            <div className="text-xs leading-relaxed text-slate-900 whitespace-pre-wrap pb-3 mb-2 border-b border-slate-300">
              {comment}
            </div>
          )}
          <div className="space-y-5 pt-1" aria-label="Handwritten comment lines">
            <div className="border-b border-slate-300 h-4" />
            <div className="border-b border-slate-300 h-4" />
            {!hasTypedComment && (
              <>
                <div className="border-b border-slate-300 h-4" />
                <div className="border-b border-slate-300 h-4" />
              </>
            )}
          </div>
        </div>

        {/* 3-Column Sign-Off Strip */}
        <div className="grid grid-cols-3 gap-8 pt-6 text-[11px] text-slate-700">
          <div>
            <div className="min-h-[26px] flex items-end pb-1 font-medium text-slate-900">
              {preparedBy || ''}
            </div>
            <div className="border-t border-slate-400 pt-1.5 flex items-center justify-between gap-2">
              <span className="font-semibold text-slate-900">
                {t(lang, 'Prepared By', 'প্রস্তুতকারী')}
              </span>
              <span className="text-slate-500">{t(lang, 'Date: ________', 'তারিখ: ________')}</span>
            </div>
          </div>

          <div>
            <div className="min-h-[26px]" />
            <div className="border-t border-slate-400 pt-1.5 flex items-center justify-between gap-2">
              <span className="font-semibold text-slate-900">
                {t(lang, 'Mill In-Charge', 'মিল ইন-চার্জ')}
              </span>
              <span className="text-slate-500">{t(lang, 'Date: ________', 'তারিখ: ________')}</span>
            </div>
          </div>

          <div>
            <div className="min-h-[26px]" />
            <div className="border-t border-slate-400 pt-1.5 flex items-center justify-between gap-2">
              <span className="font-semibold text-slate-900">
                {t(lang, 'Approved By (Mgmt)', 'অনুমোদন (ম্যানেজমেন্ট)')}
              </span>
              <span className="text-slate-500">{t(lang, 'Date: ________', 'তারিখ: ________')}</span>
            </div>
          </div>
        </div>

        <div className="pt-2 border-t border-slate-200 flex items-center justify-between text-[10px] text-slate-500">
          <span>
            {t(
              lang,
              'Captain Steel & Re-Rolling Mills · Official Production Record',
              'ক্যাপ্টেন স্টিল অ্যান্ড রি-রোলিং মিলস · অফিসিয়াল প্রোডাকশন রিপোর্ট',
            )}
          </span>
          <span>{reportTitle}</span>
        </div>
      </div>
    </section>
  );
}
