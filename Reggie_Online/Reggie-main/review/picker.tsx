// Standalone development-only component harness. It is not the authenticated app
// entry point and is excluded from the production index.html build.
import React from "react";
import { createRoot } from "react-dom/client";
import { Picker, Workspace } from "../src/ReggieAccess";
import type { User } from "firebase/auth";
import type { Grant } from "../src/reggiePermissions";
import "../src/index.css";

const fixture = (window as Window & { __REGGIE_PICKER_FIXTURE__?: { email: string; grants: Grant[]; workspace?: boolean } }).__REGGIE_PICKER_FIXTURE__;
if (!import.meta.env.DEV || !fixture) throw new Error("This component harness requires Playwright fixture data in development.");
createRoot(document.getElementById("root")!).render(
  fixture.workspace ? <Workspace user={{
    uid: "standalone-layout-fixture", email: fixture.email, emailVerified: true,
    metadata: { lastSignInTime: new Date().toUTCString() }, getIdToken: async () => "standalone-fixture-only",
  } as unknown as User} /> : <Picker email={fixture.email} grants={fixture.grants} onSignOut={() => {}} />
);
