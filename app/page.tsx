"use client";
import { AppProviders } from "./providers/AppProviders";
import { AuthSection } from "./components/AuthSection";
import { MainLayout } from "./components/MainLayout";
import { HubRouter } from "./components/HubRouter";
import DraftNightBanner from "../components/DraftNightBanner";
import StartupAutoSave from "../components/StartupAutoSave";
import { useAppState } from "./hooks/useAppState";

export default function Home() {
  const { providerProps, authSectionProps, mainLayoutProps, hubRouterProps, draftBannerProps, startupSaveProps } = useAppState();
  return (
    <AppProviders {...providerProps}>
      <AuthSection {...authSectionProps} />
      <StartupAutoSave {...startupSaveProps} />
      <MainLayout {...mainLayoutProps}>
        <DraftNightBanner {...draftBannerProps} />
        <HubRouter {...hubRouterProps} />
      </MainLayout>
    </AppProviders>
  );
}
