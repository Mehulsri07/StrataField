import { lazy, Suspense, type ReactNode } from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import { isPhone } from "@/lib/platform";
import { AppShell } from "@/components/app/AppShell";
import { NotFound } from "@/components/app/Page";

const Home = lazy(() => import("@/pages/Home").then((m) => ({ default: m.Home })));
const Settings = lazy(() => import("@/pages/Settings").then((m) => ({ default: m.Settings })));
const RecycleBin = lazy(() => import("@/pages/RecycleBin").then((m) => ({ default: m.RecycleBin })));
const Borewells = lazy(() => import("@/pages/Borewells").then((m) => ({ default: m.Borewells })));
const BorewellDetail = lazy(() => import("@/pages/BorewellDetail").then((m) => ({ default: m.BorewellDetail })));
const BorewellForm = lazy(() => import("@/pages/BorewellForm").then((m) => ({ default: m.BorewellForm })));
const MapPage = lazy(() => import("@/pages/MapPage").then((m) => ({ default: m.MapPage })));
const EditLayers = lazy(() => import("@/pages/EditLayers").then((m) => ({ default: m.EditLayers })));
const ImportPage = lazy(() => import("@/pages/ImportPage").then((m) => ({ default: m.ImportPage })));
const LocatePage = lazy(() => import("@/pages/LocatePage").then((m) => ({ default: m.LocatePage })));
const SectionPage = lazy(() => import("@/pages/SectionPage").then((m) => ({ default: m.SectionPage })));
const Activity = lazy(() => import("@/pages/Activity").then((m) => ({ default: m.Activity })));
const More = lazy(() => import("@/pages/More").then((m) => ({ default: m.More })));
const ExportPage = lazy(() => import("@/pages/ExportPage").then((m) => ({ default: m.ExportPage })));
/** Screens for the computer only: on the phone they lead to the Borewells list. */
const pcOnly = (screen: ReactNode) => (isPhone ? <Navigate to="/borewells" replace /> : screen);

/** Every screen. */
export default function App() {
  return (
    // Each screen loads the first time it is opened, so the app starts quickly.
    <Suspense fallback={<p className="p-6 text-muted-foreground">Loading…</p>}>
    <Routes>
      <Route element={<AppShell />}>
        <Route index element={pcOnly(<Home />)} />
        <Route path="borewells" element={<Borewells />} />
        <Route path="borewell/:id" element={<BorewellDetail />} />
        <Route path="borewell/:id/edit" element={pcOnly(<BorewellForm key="edit" mode="edit" />)} />
        <Route path="borewell/:id/layers" element={pcOnly(<EditLayers />)} />
        <Route path="map" element={<MapPage />} />
        <Route path="section" element={pcOnly(<SectionPage />)} />
        <Route path="new" element={<BorewellForm key="new" mode="new" />} />
        <Route path="field/:id" element={isPhone ? <BorewellForm key="field" mode="field" /> : <Navigate to="/borewells" replace />} />
        <Route path="import" element={pcOnly(<ImportPage />)} />
        <Route path="locate" element={pcOnly(<LocatePage />)} />
        <Route path="export" element={pcOnly(<ExportPage />)} />
        <Route path="activity" element={pcOnly(<Activity />)} />
        <Route path="recycle-bin" element={pcOnly(<RecycleBin />)} />
        <Route path="more" element={<More />} />
        <Route path="settings" element={pcOnly(<Settings />)} />
        <Route path="*" element={<NotFound />} />
      </Route>
    </Routes>
    </Suspense>
  );
}
