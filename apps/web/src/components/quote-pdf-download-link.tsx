import type { AnchorHTMLAttributes, ReactNode } from "react";

type QuotePdfDownloadLinkProps = Omit<
  AnchorHTMLAttributes<HTMLAnchorElement>,
  "download" | "href" | "target"
> & {
  identifier: string;
  children: ReactNode;
};

export function QuotePdfDownloadLink({
  children,
  identifier,
  ...props
}: QuotePdfDownloadLinkProps) {
  const href = `/api/pdfs/quotes/${encodeURIComponent(identifier)}?download=1`;

  return (
    <a {...props} download href={href}>
      {children}
    </a>
  );
}
