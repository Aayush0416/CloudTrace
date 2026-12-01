import { useEffect, useRef, useState } from "react";
import { usePrefs } from "../../lib/prefs";

/** Google Identity Services button. The returned credential is an ID token that the backend verifies. */
export default function GoogleButton({
  clientId,
  onCredential,
}: {
  clientId: string;
  onCredential: (c: string) => void;
}) {
  const box = useRef<HTMLDivElement>(null),
    cb = useRef(onCredential),
    { theme } = usePrefs(),
    [failed, setFailed] = useState(false);
  cb.current = onCredential;
  useEffect(() => {
    const init = () => {
      const g = (window as any).google;
      g.accounts.id.initialize({
        client_id: clientId,
        callback: (r: { credential: string }) => cb.current(r.credential),
      });
      g.accounts.id.renderButton(box.current, {
        theme: theme === "dark" ? "filled_black" : "outline",
        size: "large",
        width: Math.min(320, Math.max(200, (box.current?.clientWidth ?? 320) | 0)),
        text: "continue_with",
        shape: "rectangular",
      });
    };
    if ((window as any).google?.accounts) return init();
    let s = document.querySelector<HTMLScriptElement>("script[data-gsi]");
    if (!s) {
      s = document.createElement("script");
      s.src = "https://accounts.google.com/gsi/client";
      s.async = true;
      s.dataset.gsi = "1";
      document.head.appendChild(s);
    }
    const fail = () => setFailed(true);
    s.addEventListener("load", init);
    s.addEventListener("error", fail);
    return () => {
      s!.removeEventListener("load", init);
      s!.removeEventListener("error", fail);
    };
  }, [clientId, theme]);
  return (
    <>
      <div ref={box} className="flex w-full justify-center" />
      {failed && (
        <p className="text-center text-xs text-muted">
          Google sign-in could not load. Use your email and password instead.
        </p>
      )}
    </>
  );
}
