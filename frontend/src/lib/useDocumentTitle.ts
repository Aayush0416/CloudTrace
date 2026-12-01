import { useEffect } from "react";

/** Keeps the browser tab title (and screen-reader page announcement) in step with the current page. */
export function useDocumentTitle(page?: string) {
  useEffect(() => {
    document.title = page ? `${page} · CloudTrace` : "CloudTrace";
  }, [page]);
}
