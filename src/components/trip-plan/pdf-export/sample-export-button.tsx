"use client";

import { Download } from "lucide-react";
import { useRef, useState } from "react";

import type { Locale } from "@/domain/locale/locale";

import styles from "./export-button.module.css";
import { downloadName } from "./pdf-download";

const copy = {
  en: {
    export: "Export PDF",
    retry: "Retry PDF export",
    working: "Preparing the PDF… the first one takes about half a minute.",
    downloaded: "Download started.",
    failed: "Meri couldn’t create the PDF. Try again.",
  },
  zh: {
    export: "导出 PDF",
    retry: "重试导出 PDF",
    working: "正在准备 PDF…第一次大约要半分钟。",
    downloaded: "已开始下载。",
    failed: "Meri 未能生成 PDF，请重试。",
  },
} as const;

/**
 * A sample trip's heading with its PDF export (2026-12-06): the server prints the sample once and
 * keeps the file, so only the first download waits for the print.
 */
export function SamplePdfExportHeading({ title, slug, locale }: { readonly title: string; readonly slug: string; readonly locale: Locale }) {
  const text = copy[locale];
  const busy = useRef(false);
  const [status, setStatus] = useState<"idle" | "working" | "done" | "error">("idle");

  async function exportPdf() {
    if (busy.current) return;
    busy.current = true;
    setStatus("working");
    try {
      const response = await fetch(`/api/samples/${encodeURIComponent(slug)}/pdf`);
      if (!response.ok) throw new Error(`PDF export failed: ${response.status}`);
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = downloadName(response.headers.get("Content-Disposition"), slug);
      document.body.append(link);
      try {
        link.click();
      } finally {
        link.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
      }
      setStatus("done");
    } catch {
      setStatus("error");
    } finally {
      busy.current = false;
    }
  }

  const working = status === "working";
  return (
    <header className={styles.heading}>
      <h2 id="plan-itinerary-heading">{title}</h2>
      <div className={styles.export}>
        <div className={styles.controls}>
          <div className={styles.control}>
            <button type="button" className={styles.button} aria-disabled={working} aria-busy={working} onClick={exportPdf}>
              <Download aria-hidden="true" size={16} />
              {status === "error" ? text.retry : text.export}
            </button>
          </div>
        </div>
        {working ? (
          <div className={styles.progress} role="status">
            <p>{text.working}</p>
            <progress aria-label={text.export} />
          </div>
        ) : null}
        {status === "error" ? <p className={styles.error} role="alert">{text.failed}</p> : null}
        {status === "done" ? <p className={styles.done} role="status">{text.downloaded}</p> : null}
      </div>
    </header>
  );
}
