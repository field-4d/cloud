import { ArrowUpRight } from "lucide-react";
import {
  GoogleAuthProvider,
  signInWithCredential,
  signInWithPopup,
  type Auth,
} from "firebase/auth";

// Enable this only after the matching route is available on Field4D.
const origin = import.meta.env.VITE_FIELD4D_SHARED_LOGIN_ORIGIN?.trim();
function trustedOrigin() {
  if (!origin) return null;
  const url = new URL(origin);
  if (
    url.origin !== origin ||
    (url.protocol !== "https:" &&
      !(
        import.meta.env.DEV &&
        ["127.0.0.1", "localhost"].includes(url.hostname) &&
        url.protocol === "http:"
      ))
  ) {
    throw new Error("Invalid Field4D shared login origin.");
  }
  return url.origin;
}

export function AnalyzeLink() {
  return (
    <a
      className="reg-analyze"
      title="Analyze in F4D"
      href="https://field4d.com/"
      target="_blank"
      rel="noopener noreferrer"
    >
      Analyze <ArrowUpRight size={15} aria-hidden="true" />
    </a>
  );
}

export async function signInToReggie(auth: Auth) {
  const destination = trustedOrigin();
  if (!destination) return signInWithPopup(auth, new GoogleAuthProvider());

  const state = crypto.randomUUID();
  const query = new URLSearchParams({ origin: window.location.origin, state });
  const popup = window.open(
    destination + "/#/reggie-login?" + query,
    "_blank",
    "popup,width=520,height=680",
  );
  if (!popup)
    throw new Error("Allow the Field4D sign-in window and try again.");

  const idToken = await new Promise<string>((resolve, reject) => {
    let channel: MessageChannel | undefined;
    function finish(token?: string, reason = "Sign-in was cancelled.") {
      window.clearInterval(watch);
      window.clearTimeout(timeout);
      window.removeEventListener("message", connect);
      channel?.port1.close();
      popup?.close();
      if (token) resolve(token);
      else reject(new Error(reason));
    }
    function connect(event: MessageEvent) {
      if (
        channel ||
        event.origin !== destination ||
        event.source !== popup ||
        event.data?.type !== "field4d-ready" ||
        event.data.state !== state
      )
        return;
      channel = new MessageChannel();
      channel.port1.onmessage = ({ data }) => {
        if (
          data?.type === "field4d-google" &&
          typeof data.idToken === "string" &&
          data.idToken
        )
          finish(data.idToken);
      };
      popup?.postMessage({ type: "reggie-connect", state }, destination!, [
        channel.port2,
      ]);
    }
    window.addEventListener("message", connect);
    const watch = window.setInterval(() => {
      if (popup.closed) finish();
    }, 400);
    const timeout = window.setTimeout(
      () => finish(undefined, "Sign-in timed out. Try again."),
      180_000,
    );
  });
  return signInWithCredential(auth, GoogleAuthProvider.credential(idToken));
}
