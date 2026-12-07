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

export function lockNotificationBackgroundScroll(documentLike: ScrollLockDocument) {
  const { documentElement, body } = documentLike;
  const rootHadPanelClass = documentElement.classList.contains("notification-panel-open");
  const previousRootOverflow = documentElement.style.overflow;
  const previousRootOverscroll = documentElement.style.overscrollBehavior;
  const previousBodyOverflow = body.style.overflow;
  const previousBodyOverscroll = body.style.overscrollBehavior;

  documentElement.classList.add("notification-panel-open");
  documentElement.style.overflow = "hidden";
  documentElement.style.overscrollBehavior = "none";
  body.style.overflow = "hidden";
  body.style.overscrollBehavior = "none";

  return () => {
    documentElement.style.overflow = previousRootOverflow;
    documentElement.style.overscrollBehavior = previousRootOverscroll;
    body.style.overflow = previousBodyOverflow;
    body.style.overscrollBehavior = previousBodyOverscroll;
    if (!rootHadPanelClass) documentElement.classList.remove("notification-panel-open");
  };
}
