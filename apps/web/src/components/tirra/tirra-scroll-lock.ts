type ScrollStyle = {
  overflow: string;
  overscrollBehavior: string;
};

type ScrollLockDocument = {
  documentElement: {
    classList: Pick<DOMTokenList, "add" | "contains" | "remove">;
    style: ScrollStyle;
  };
  body: { style: ScrollStyle };
};

export function lockTirraBackgroundScroll(documentLike: ScrollLockDocument) {
  const { documentElement, body } = documentLike;
  const rootHadDialogClass = documentElement.classList.contains("tirra-dialog-open");
  const previousRootOverflow = documentElement.style.overflow;
  const previousRootOverscroll = documentElement.style.overscrollBehavior;
  const previousBodyOverflow = body.style.overflow;
  const previousBodyOverscroll = body.style.overscrollBehavior;

  documentElement.classList.add("tirra-dialog-open");
  documentElement.style.overflow = "hidden";
  documentElement.style.overscrollBehavior = "none";
  body.style.overflow = "hidden";
  body.style.overscrollBehavior = "none";

  return () => {
    documentElement.style.overflow = previousRootOverflow;
    documentElement.style.overscrollBehavior = previousRootOverscroll;
    body.style.overflow = previousBodyOverflow;
    body.style.overscrollBehavior = previousBodyOverscroll;
    if (!rootHadDialogClass) documentElement.classList.remove("tirra-dialog-open");
  };
}
