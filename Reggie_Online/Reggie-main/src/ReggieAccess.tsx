import { PiLiveProvider, PiLiveToolbar, usePiLiveReady } from "./PiLive";
import { deviceLeaseApi, restoredView, viewKey, type View } from "./piLease";
import { sensorSnapshotScope, useSensorSnapshots } from "./features/dashboard/useSensorSnapshots";
import { useSensorPolling } from "./features/dashboard/useSensorPolling";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { BookOpen, LogOut, Settings } from "lucide-react";
import { getApp, getApps, initializeApp } from "firebase/app";
import {
  browserLocalPersistence,
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  setPersistence,
  signOut,
  type User,
} from "firebase/auth";
import App from "./App";
import ReggieDashboardPicker, { experimentIdentity, type DashboardSelection } from "./ReggieDashboardPicker";
import { AnalyzeLink } from "./field4dSignIn";
import {
  fetchSensorsByExperiment,
  awaitSensorGroups,
} from "./features/dashboard/api";
import type { AppSensor, Experiment } from "./features/dashboard/types";
import ExperimentTabs from "./features/dashboard/components/ExperimentTabs";
import { DASHBOARD_ALL_TAB } from "./features/dashboard/constants";
import SensorCard from "./features/dashboard/components/SensorCard";
import { sensorStatusMeta } from "./features/dashboard/selectors";
import {
  formatSensorTimestamp,
  getSensorDisplayName,
} from "./features/dashboard/utils";
import {
  fetchGrants,
  grantsSystemManagement,
  isCurrent,
  type Grant,
} from "./reggiePermissions";
import "./ReggieAccess.css";
import OnboardingTour, { type TourPanel } from "./OnboardingTour";
import useReggieTutorial from "./useReggieTutorial";
import useTutorialDisplay from "./useTutorialDisplay";

const config = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
};
const auth = Object.values(config).every(Boolean)
  ? getAuth(getApps().length ? getApp() : initializeApp(config))
  : null;
const SESSION_LIFETIME_MS = 86_400_000;
async function signOutOfReggie() {
  sessionStorage.removeItem(viewKey);
  if (auth) await signOut(auth);
  localStorage.removeItem("userData");
  localStorage.removeItem("jwtToken");
}
const message = (err: unknown) =>
  err instanceof Error ? err.message : "Request failed.";

export default function ReggieAccess() {
  const [user, setUser] = useState<User | null>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!auth) return;
    let active = true;
    let unsubscribe = () => {};
    async function restore() {
      // Firebase owns the persisted credentials. Restore before offering login.
      await setPersistence(auth!, browserLocalPersistence);
      if (!active) return;
      unsubscribe = onAuthStateChanged(auth!, (restored) => {
        if (restored && !(Date.now() < Date.parse(restored.metadata.lastSignInTime || "") + SESSION_LIFETIME_MS)) {
          setUser(null);
          void signOutOfReggie().catch(e => setError(message(e)));
        } else {
          if (!restored) sessionStorage.removeItem(viewKey);
          setUser(restored);
        }
      }, (e) => { setError(e.message); setUser(null); });
    }
    void restore().catch(e => { if (active) { setError(message(e)); setUser(null); } });
    return () => { active = false; unsubscribe(); };
  }, []);
  useEffect(() => {
    if (!auth || !user) return;
    const remaining =
      Date.parse(user.metadata.lastSignInTime || "") + SESSION_LIFETIME_MS - Date.now();
    const timer = window.setTimeout(
      () => {
        void signOutOfReggie().catch((e) => setError(message(e)));
      },
      Math.max(0, remaining),
    );
    return () => clearTimeout(timer);
  }, [user]);
  async function login() {
    if (!auth) return;
    setBusy(true);
    setError("");
    try {
      await signInWithPopup(auth, new GoogleAuthProvider());
      // The popup completes authentication; keep the workspace in its opener.
      window.focus();
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  if (auth && user === undefined) {
    return <main className="reg-access" aria-busy="true">
      <section className="reg-panel"><p role="status">Restoring your session?</p></section>
    </main>;
  }
  if (
    user &&
    auth &&
    user.email &&
    user.emailVerified &&
    Date.now() < Date.parse(user.metadata.lastSignInTime || "") + SESSION_LIFETIME_MS
  ) {
    return <Workspace key={user.uid} user={user} />;
  }
  return (
    <main className="reg-login">
      <section className="reg-login-card" aria-label="Reggie sign in">
        <div className="reg-login-brand">
          <div className="reg-login-logo-frame"><img className="reg-login-logo" src="/logo.png" alt="Field4D" /></div>
          <p className="reg-login-eyebrow">YOUR FIELD. CONNECTED.</p>
          <h1><span className="reg-login-title-reggie">Reggie</span>{" "}<span className="reg-login-title-online">Online</span></h1>
        </div>
        <p>Sign in with Google to open your Field4D experiments.</p>
        <button disabled={!auth || busy || user === undefined} onClick={login}>
          {busy
            ? "Signing in…"
            : auth && user === undefined
              ? "Checking session…"
              : "Sign in with Google"}
        </button>
        {!auth && (
          <p role="alert">
            Firebase settings are missing. Check the Reggie environment file.
          </p>
        )}
        {user && (!user.email || !user.emailVerified) && (
          <p role="alert">Choose a Google account with a verified email.</p>
        )}
        {error && <p role="alert">{error}</p>}
      </section>
    </main>
  );
}

export function Workspace({ user }: { user: User }) {
  const [rows, setRows] = useState<Grant[] | null>(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const controller = new AbortController();
    setRows(null);
    setError("");
    fetchGrants(user, controller.signal)
      .then((value) => {
        if (!controller.signal.aborted) {
          setNow(Date.now());
          setRows(value);
        }
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(message(e));
      });
    return () => controller.abort();
  }, [user, attempt]);
  useEffect(() => {
    const boundaries = (rows || [])
      .flatMap((row) => [
        Date.parse(row.valid_from || ""),
        Date.parse(row.valid_until || ""),
      ])
      .filter((t) => t > now);
    if (!boundaries.length) return;
    const timer = setTimeout(
      () => setNow(Date.now()),
      Math.min(
        2_147_000_000,
        Math.max(1, Math.min(...boundaries) - Date.now()),
      ),
    );
    return () => clearTimeout(timer);
  }, [rows, now]);
  const grants = useMemo(() => rows?.filter((row) => isCurrent(row, now)) || [], [rows, now]);
  const [logoutError, setLogoutError] = useState("");
  async function logout() {
    try {
      await signOutOfReggie();
    } catch (e) {
      setLogoutError(message(e));
    }
  }
  const entryAccount = <EntryAccount email={user.email!} onSignOut={() => void logout()} />;
  return (
    <>
      {logoutError && <p role="alert">{logoutError}</p>}
      {grants.length ? (
        <Picker
          grants={grants}
          email={user.email!}
          onSignOut={() => void logout()}
          entryAccount={entryAccount}
        />
      ) : (
        <main className="reg-access">
          <section className="reg-panel reg-entry-panel">
            {entryAccount}
            <h1>Open a dashboard</h1>
            <p role={error ? "alert" : "status"}>
              {error ||
                (rows
                  ? "No current Field4D permissions for this account."
                  : "Loading permissions…")}
            </p>
            {(error || rows) && (
              <button onClick={() => setAttempt((a) => a + 1)}>
                Reload permissions
              </button>
            )}
          </section>
        </main>
      )}
    </>
  );
}

function EntryAccount({ email, onSignOut }: { email: string; onSignOut: () => void }) {
  return <div className="reg-entry-account" data-testid="reggie-entry-account">
    <img className="reg-entry-logo" src="/logo.png" alt="Field4D" />
    <h2>Welcome back</h2>
    <div className="reg-entry-details">
      <p data-testid="reggie-entry-email">{email}</p>
      <button type="button" className="reg-entry-signout" onClick={onSignOut}>Sign out</button>
    </div>
  </div>;
}

export function Picker({ grants, email, onSignOut, entryAccount }: {
  grants: Grant[];
  email: string;
  onSignOut: () => void;
  entryAccount?: ReactNode;
}) {
  const [opened, setOpened] = useState<DashboardSelection | null>(null);
  const leaseApi = useMemo(() => opened && deviceLeaseApi(opened.system), [opened]);
  const [resume, setResume] = useState(() => restoredView(email));
  const [view, setView] = useState<View | null>(null);
  function enter(selection: DashboardSelection, restoring = false) {
    const next = restoring ? resume : {
      account: email, system: selection.system.key, experiment: selection.experiment ? experimentIdentity(selection.experiment) : "",
      deadline: 0, stopped: true,
    };
    if (next) sessionStorage.setItem(viewKey, JSON.stringify(next));
    else sessionStorage.removeItem(viewKey);
    setResume(null);
    setView(next);
    setOpened(selection);
  }
  const systemGrants = useMemo(() => grants.filter(grant => opened
    && grant.email.trim().toLowerCase() === email.trim().toLowerCase()
    && isCurrent(grant, Date.now())
    && grant.owner === opened.system.owner && grant.mac_address === opened.system.mac_address
  ), [grants, opened, email]);
  const experiments = useMemo(() => (opened?.experiments ?? []).filter(exp =>
    systemGrants.some(grant => grant.experiment === "*" || grant.experiment === exp.name)
  ), [opened, systemGrants]);
  const allowed = systemGrants.length > 0 && (!opened?.experiment || experiments.includes(opened.experiment));
  const canManage = systemGrants.some(grantsSystemManagement);
  useEffect(() => {
    if (opened && !allowed) { sessionStorage.removeItem(viewKey); setOpened(null); setView(null); }
  }, [opened, allowed]);
  const back = () => { sessionStorage.removeItem(viewKey); setOpened(null); setView(null); };
  const logout = () => { back(); onSignOut(); };
  const dashboard = opened && allowed && (canManage && opened.experiment?.status !== "ENDED" ? (
      <App entry={{
        connection: { owner: opened.system.owner, mac_address: opened.system.mac_address,
          pi_label: opened.system.label, email },
        experiment: opened.experiment, back, onSignOut: logout,
      }} />
    ) : <ReadOnlyDashboard
      selection={opened} experiments={experiments} back={back} onSignOut={logout} />);
  return <>
    <div hidden={Boolean(opened)}>
      <ReggieDashboardPicker grants={grants} email={email} onOpen={enter} resume={resume} entryAccount={entryAccount} />
    </div>
    {dashboard && view
      ? <PiLiveProvider key={view.system} initial={view} api={leaseApi}>{dashboard}</PiLiveProvider> : dashboard}
  </>;
}

// Restricted dashboards use only per-experiment reads, including on ALL.
function ReadOnlyDashboard({ selection, experiments, back, onSignOut }: {
  selection: DashboardSelection;
  experiments: Experiment[];
  back: () => void;
  onSignOut: () => void;
}) {
  const [selectedKey, setSelectedKey] = useState(selection.experiment
    ? experimentIdentity(selection.experiment) : DASHBOARD_ALL_TAB);
  const experiment = experiments.find(row => experimentIdentity(row) === selectedKey);
  const tabs = [
    { key: DASHBOARD_ALL_TAB, label: "ALL", experiment: null },
    ...experiments.map(exp => ({ key: experimentIdentity(exp), label: exp.name, experiment: exp })),
  ];
  const scope = useMemo(() => experiment ? [experiment] : experiments, [experiment, experiments]);
  const activeTab = experiment ? selectedKey : DASHBOARD_ALL_TAB;
  // Drop previous readings immediately when changing tabs or losing a grant.
  return <ExperimentReadings key={JSON.stringify([activeTab, scope.map(experimentIdentity)])}
    selection={selection} experiment={experiment} scope={scope} back={back} onSignOut={onSignOut}
    tabs={<ExperimentTabs dashboardTabs={tabs} selectedTabKey={activeTab}
      onSelectTab={tab => setSelectedKey(tab.key)} />} />;
}

function ExperimentReadings({ selection, experiment, scope, back, onSignOut, tabs }: {
  selection: DashboardSelection;
  experiment?: Experiment;
  scope: Experiment[];
  back: () => void;
  onSignOut: () => void;
  tabs: ReactNode;
}) {
  const [settingsOpen, setSettingsOpen] = useState(false);
  const showTutorialPanel = useCallback((panel?: TourPanel) => setSettingsOpen(panel === "settings"), []);
  const [selectedId, setSelectedId] = useState("");
  const [inventory, setSensors] = useState<AppSensor[] | null>(null);
  const [snapshotReadyScope, setSnapshotReadyScope] = useState("");
  const readings = useSensorSnapshots(inventory ?? [], selection.system.owner, selection.system.mac_address,
    scope.map(exp => exp.name), false, setSnapshotReadyScope);
  const sensors = inventory ? readings : null;
  const [error, setError] = useState("");
  useSensorPolling(JSON.stringify(scope.map(experimentIdentity)), false, async signal => {
    try {
      const groups = await awaitSensorGroups(scope.map(async exp => {
        const rows = await fetchSensorsByExperiment(exp.owner, exp.mac_address, exp.name, "", false, "metadata", signal);
        return rows.filter(sensor => sensor.owner === exp.owner
          && sensor.mac_address === exp.mac_address && sensor.experiment === exp.name);
      }));
      if (!signal.aborted) {
        setSensors(groups.flat());
        setError("");
      }
    } catch (e) {
      if (!signal.aborted) setError(message(e));
    }
  });
  const tutorialScope = JSON.stringify([selection.system.key, experiment?.id ?? DASHBOARD_ALL_TAB]);
  const piLiveReady = usePiLiveReady();
  const tutorial = useReggieTutorial({ enabled: true,
    ready: piLiveReady && inventory !== null && !error && (scope.length === 0 || snapshotReadyScope === sensorSnapshotScope(
      selection.system.owner, selection.system.mac_address, scope.map(exp => exp.name))),
    scope: tutorialScope, management: false, onPanel: showTutorialPanel,
  });
  const display = useTutorialDisplay({ sensors, error, experiment, tabs, selectedId,
    systemLabel: selection.system.label }, tutorial.active, tutorialScope);
  const view = display.value;
  return (
    <>
    <header className={`appHeader ${tutorial.active ? "tutorial-display-frozen" : ""}`} aria-label="Experiment toolbar">
      <div className="header-left"><button type="button" className="ping-btn" data-tour="main-home" onClick={back}>Change selection</button></div>
      <div className="header-center"><div className="header-meta" data-tour="main-overview">
        <span className="header-meta-strong">System: {view.systemLabel}</span>
        {view.tabs}
        {view.sensors && <strong className="header-sensor-count" data-tour="sensor-count">{view.sensors.length} {view.sensors.length === 1 ? "sensor" : "sensors"}</strong>}
        <span className="header-readonly-status">{view.experiment?.status && `${view.experiment.status} · `}Read only</span>
      </div></div>
      <div className="header-right">
        <AnalyzeLink />
        <button type="button" className="ping-btn ping-btn-green" disabled title="Experiment management requires a current management dashboard">New EXP</button>
        <div className="settings-btn-wrap">
          <button type="button" className="icon-btn" data-tour="main-settings" aria-label="Settings" title="Settings"
            aria-expanded={settingsOpen} aria-controls="reg-dashboard-settings-menu" onClick={() => setSettingsOpen(value => !value)}>
            <Settings size={20} />
          </button>
          <div id="reg-dashboard-settings-menu" data-tour="main-settings-menu" className={`settings-dropdown ${settingsOpen ? "open" : ""}`}>
            <button type="button" className="settings-option settings-tutorial" onClick={() => tutorial.start("dashboard")}><BookOpen size={16} aria-hidden="true" /> View tutorial</button>
            <button type="button" className="settings-option reg-sign-out" onClick={onSignOut}><LogOut size={15} /> Sign out</button>
          </div>
        </div>
      </div>
      <PiLiveToolbar frozen={tutorial.active} />
    </header>
    <main className={`reg-access ${tutorial.active ? "tutorial-display-frozen" : ""}`} data-testid="reggie-readings" data-owner={selection.system.owner}
      data-system={selection.system.mac_address} data-experiment-id={view.experiment?.id}>
      <section className="reg-panel readings">
        <h1 className="experiment-heading">{view.experiment?.name ?? "All accessible experiments"}</h1>
        {view.error && <p role="alert">{view.error}</p>}
        {!view.sensors?.length && !view.error && (
          <p>
            {view.sensors ? "No accessible sensors." : "Loading readings…"}
          </p>
        )}
        <div className="reg-sensors">
          {view.sensors?.map((sensor, index) => {
            const status = sensorStatusMeta(sensor, tutorial.active ? display.now : undefined);
            const open = () => setSelectedId(JSON.stringify([sensor.experiment, sensor.id]));
            return (
              <SensorCard
                key={JSON.stringify([sensor.experiment, sensor.id])}
                sensor={sensor}
                className={status.kind}
                statusLabel={status.label}
                pinging={false}
                tourAttr={index === 0 ? "main-open-sensor" : undefined}
                registerRef={() => {}}
                onClick={open}
                onDoubleClick={open}
                copyText={(text) => {
                  void navigator.clipboard
                    .writeText(text)
                    .catch((e) => setError(message(e)));
                }}
              />
            );
          })}
        </div>
        {view.sensors
          ?.filter((sensor) => JSON.stringify([sensor.experiment, sensor.id]) === view.selectedId)
          .map((sensor) => (
            <section
              className="reg-packet"
              aria-label="Sensor details"
              key={JSON.stringify([sensor.experiment, sensor.id])}
            >
              <h2>Sensor details · {getSensorDisplayName(sensor)}</h2>
              <p>
                {sensor.lla || sensor.id} ·{" "}
                {formatSensorTimestamp(sensor.lastSeen)}
              </p>
              <dl>
                {Object.entries(sensor.liveData || {})
                  .filter(
                    ([, value]) => value != null && typeof value !== "object",
                  )
                  .map(([field, value]) => (
                    <div key={field}>
                      <dt>{field}</dt>
                      <dd>{String(value)}</dd>
                    </div>
                  ))}
              </dl>
              <button onClick={() => setSelectedId("")}>Close details</button>
            </section>
          ))}
      </section>
    </main>
    <OnboardingTour active={tutorial.active} label={tutorial.label} stepIndex={tutorial.stepIndex}
      steps={tutorial.steps} onNext={tutorial.next} onBack={tutorial.back} onClose={tutorial.finish} />
    </>
  );
}
