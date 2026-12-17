type DownloadAnchor = Pick<HTMLAnchorElement, "click" | "download" | "href" | "remove">;

export type QuotePdfDownloadBrowser = {
  fetch: typeof fetch;
  createAnchor?: () => DownloadAnchor;
  createObjectUrl?: (blob: Blob) => string;
  mountAnchor?: (anchor: DownloadAnchor) => void;
  revokeObjectUrl?: (url: string) => void;
  schedule?: (callback: () => void) => void;
};

function defaultBrowser(): Required<QuotePdfDownloadBrowser> {
  return {
    fetch: window.fetch.bind(window),
    createAnchor: () => document.createElement("a"),
    createObjectUrl: (blob) => URL.createObjectURL(blob),
    mountAnchor: (anchor) => document.body.appendChild(anchor as HTMLAnchorElement),
    revokeObjectUrl: (url) => URL.revokeObjectURL(url),
    schedule: (callback) => window.setTimeout(callback, 30_000),
  };
}

function filenameFrom(response: Response, identifier: string) {
  const disposition = response.headers.get("content-disposition") ?? "";
  const quoted = disposition.match(/filename="([^"]+)"/i)?.[1];
  if (quoted) return quoted;
  const safeIdentifier = identifier.replace(/[^a-zA-Z0-9._-]+/g, "_").replace(/^_+|_+$/g, "");
  return `presupuesto_${safeIdentifier || "starlim"}.pdf`;
}

async function responseError(response: Response) {
  const payload = await response.json().catch(() => null) as { error?: unknown } | null;
  return typeof payload?.error === "string" && payload.error.trim()
    ? payload.error
    : "No pudimos descargar el PDF del presupuesto";
}

export async function downloadQuotePdf(
  identifier: string,
  browser: QuotePdfDownloadBrowser = defaultBrowser(),
) {
  const response = await browser.fetch(
    `/api/pdfs/quotes/${encodeURIComponent(identifier)}?download=1`,
    { cache: "no-store", credentials: "same-origin" },
  );
  if (!response.ok) throw new Error(await responseError(response));

  const blob = await response.blob();
  const createObjectUrl = browser.createObjectUrl ?? defaultBrowser().createObjectUrl;
  const createAnchor = browser.createAnchor ?? defaultBrowser().createAnchor;
  const mountAnchor = browser.mountAnchor ?? defaultBrowser().mountAnchor;
  const revokeObjectUrl = browser.revokeObjectUrl ?? defaultBrowser().revokeObjectUrl;
  const schedule = browser.schedule ?? defaultBrowser().schedule;
  const url = createObjectUrl(blob);
  const anchor = createAnchor();
  anchor.href = url;
  anchor.download = filenameFrom(response, identifier);
  mountAnchor(anchor);
  anchor.click();
  anchor.remove();
  schedule(() => revokeObjectUrl(url));
}
