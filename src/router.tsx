import { AlertCircle, RefreshCw } from "lucide-react";
import { Suspense, type ReactNode } from "react";
import { createBrowserRouter, Outlet, type RouteObject } from "react-router-dom";
import { NotificationDrawer, NotificationToasts } from "./components/NotificationCenter";
import { LoadingScreen } from "./components/UI";
import { hasChunkLoadFailure, lazyRetry } from "./lib/lazy-retry";
import { useGlobalNotifications } from "./lib/notifications";
import { HomePage } from "./pages/HomePage";
import { NotFoundPage } from "./pages/NotFoundPage";

const loadCreateTrip = () =>
  import("./pages/CreateTripPage").then((m) => ({ default: m.CreateTripPage }));
const loadJoinTrip = () =>
  import("./pages/JoinTripPage").then((m) => ({ default: m.JoinTripPage }));
const loadLobby = () => import("./pages/LobbyPage").then((m) => ({ default: m.LobbyPage }));
const loadLiveTrip = () =>
  import("./pages/LiveTripPage").then((m) => ({ default: m.LiveTripPage }));
const loadSummary = () => import("./pages/SummaryPage").then((m) => ({ default: m.SummaryPage }));
const loadAdmin = () => import("./pages/AdminPage").then((m) => ({ default: m.AdminPage }));
const loadPrivacy = () => import("./pages/PrivacyPage").then((m) => ({ default: m.PrivacyPage }));

const prefetched = new Set<string>();
export function prefetchRoute(path: string): void {
  const key = path.split("?")[0] ?? "/";
  const bucket = key.startsWith("/create")
    ? "create"
    : key.startsWith("/join")
      ? "join"
      : key.startsWith("/lobby")
        ? "lobby"
        : key.startsWith("/trip")
          ? "trip"
          : key.startsWith("/summary")
            ? "summary"
            : key.startsWith("/admin")
              ? "admin"
              : key.startsWith("/privacy")
                ? "privacy"
                : null;
  if (!bucket || prefetched.has(bucket)) return;
  prefetched.add(bucket);
  const map: Record<string, () => Promise<unknown>> = {
    create: loadCreateTrip,
    join: loadJoinTrip,
    lobby: loadLobby,
    trip: loadLiveTrip,
    summary: loadSummary,
    admin: loadAdmin,
    privacy: loadPrivacy,
  };
  void map[bucket]?.().catch(() => prefetched.delete(bucket));
}

const CreateTripPage = lazyRetry(loadCreateTrip, "create");
const JoinTripPage = lazyRetry(loadJoinTrip, "join");
const LobbyPage = lazyRetry(loadLobby, "lobby");
const LiveTripPage = lazyRetry(loadLiveTrip, "trip");
const SummaryPage = lazyRetry(loadSummary, "summary");
const AdminPage = lazyRetry(loadAdmin, "admin");
const PrivacyPage = lazyRetry(loadPrivacy, "privacy");

function Lazy({ children }: { children: ReactNode }) {
  return <Suspense fallback={<LoadingScreen message="Loading page..." />}>{children}</Suspense>;
}

function RootLayout() {
  useGlobalNotifications();
  return (
    <>
      <NotificationToasts />
      <NotificationDrawer />
      <Outlet />
    </>
  );
}

/** Zero-hook error fallback so even split-HMR hook errors recover cleanly. */
function RouteErrorFallback() {
  const isChunkUpdate = hasChunkLoadFailure();
  return (
    <div className="min-h-[100dvh] flex flex-col items-center justify-center bg-surface-dim p-6 text-center text-on-surface">
      <div className="max-w-sm w-full rounded-[16px] bg-surface p-6 shadow-2 space-y-4 border border-outline">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-primary-container text-primary">
          {isChunkUpdate ? <RefreshCw className="h-7 w-7" /> : <AlertCircle className="h-7 w-7" />}
        </div>
        <h2 className="text-[20px] font-medium">
          {isChunkUpdate ? "Page needs a quick reload" : "Something interrupted this view"}
        </h2>
        <p className="text-[13px] text-on-surface-muted">
          {isChunkUpdate
            ? "The app updated in the background. Reload to connect cleanly to your convoy."
            : "Your convoy session is safe. Try reloading this view or return home."}
        </p>
        <div className="flex flex-col gap-2 pt-1">
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="h-12 w-full rounded-full bg-primary text-on-primary text-[14px] font-medium hover:bg-primary-hover cursor-pointer"
          >
            {isChunkUpdate ? "Reload Trip Mode" : "Try Again"}
          </button>
          <a
            href="/"
            className="inline-flex h-10 w-full items-center justify-center rounded-full text-[13px] font-medium text-primary hover:bg-primary/5"
          >
            Back to Home
          </a>
        </div>
      </div>
    </div>
  );
}

export const routes: RouteObject[] = [
  {
    path: "/",
    element: <RootLayout />,
    errorElement: <RouteErrorFallback />,
    children: [
      { index: true, element: <HomePage /> },
      {
        path: "create",
        element: (
          <Lazy>
            <CreateTripPage />
          </Lazy>
        ),
      },
      {
        path: "join/:code",
        element: (
          <Lazy>
            <JoinTripPage />
          </Lazy>
        ),
      },
      {
        path: "lobby",
        element: (
          <Lazy>
            <LobbyPage />
          </Lazy>
        ),
      },
      {
        path: "lobby/:tripId",
        element: (
          <Lazy>
            <LobbyPage />
          </Lazy>
        ),
      },
      {
        path: "trip",
        element: (
          <Lazy>
            <LiveTripPage />
          </Lazy>
        ),
      },
      {
        path: "trip/:tripId",
        element: (
          <Lazy>
            <LiveTripPage />
          </Lazy>
        ),
      },
      {
        path: "summary",
        element: (
          <Lazy>
            <SummaryPage />
          </Lazy>
        ),
      },
      {
        path: "admin",
        element: (
          <Lazy>
            <AdminPage />
          </Lazy>
        ),
      },
      {
        path: "privacy",
        element: (
          <Lazy>
            <PrivacyPage />
          </Lazy>
        ),
      },
      { path: "*", element: <NotFoundPage /> },
    ],
  },
];

export function createAppRouter() {
  return createBrowserRouter(routes);
}
