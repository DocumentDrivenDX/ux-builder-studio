import { AppPage } from "./pages/AppPage";
import { HomePage } from "./pages/HomePage";
import { AppsPage } from "./pages/AppsPage";
import { RunPage } from "./pages/RunPage";
import { CatalogPage } from "./pages/CatalogPage";
import { ServicesPage } from "./pages/ServicesPage";
import { LibraryPage } from "./pages/LibraryPage";
import { AccountPage } from "./pages/AccountPage";
import { Route, Routes } from "./router";

export function AppRoutes() {
  return (
    <Routes>
      <Route path="/" element={<HomePage />} />
      <Route path="/apps" element={<AppsPage />} />
      <Route path="/apps/:appId" element={<AppPage />} />
      <Route path="/run/:appId" element={<RunPage />} />
      <Route path="/catalog" element={<CatalogPage />} />
      <Route path="/services" element={<ServicesPage />} />
      <Route path="/library" element={<LibraryPage />} />
      <Route path="/account" element={<AccountPage />} />
    </Routes>
  );
}
