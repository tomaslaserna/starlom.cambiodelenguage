"use client";

import { useState } from "react";
import { downloadQuotePdf } from "@/lib/quote-pdf-download-client";

type QuotePdfActionsProps = {
  identifier: string;
  className?: string;
};

export function QuotePdfActions({ identifier, className }: QuotePdfActionsProps) {
  const [downloading, setDownloading] = useState(false);
  const [error, setError] = useState("");
  const viewHref = `/api/pdfs/quotes/${encodeURIComponent(identifier)}`;

  async function download() {
    if (downloading) return;
    setDownloading(true);
    setError("");
    try {
      await downloadQuotePdf(identifier);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No pudimos descargar el PDF");
    } finally {
      setDownloading(false);
    }
  }

  return (
    <>
      <a
        aria-label={`Ver PDF del presupuesto ${identifier}`}
        className={className}
        href={viewHref}
        rel="noreferrer"
        target="_blank"
      >
        Ver PDF
      </a>
      <button
        aria-label={`Descargar PDF del presupuesto ${identifier}`}
        className={className}
        disabled={downloading}
        onClick={() => void download()}
        type="button"
      >
        {downloading ? "Descargando…" : "Descargar PDF"}
      </button>
      {error ? <span className="text-xs font-semibold text-red-700" role="alert">{error}</span> : null}
    </>
  );
}
