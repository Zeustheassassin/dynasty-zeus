"use client";
import { AppProviders } from "./providers/AppProviders";
import { AuthSection } from "./components/AuthSection";
import { MainLayout } from "./components/MainLayout";
import { HubRouter } from "./components/HubRouter";
import DraftNightBanner from "../components/DraftNightBanner";
import { useAppState } from "./hooks/useAppState";

export default function Home() {
  const { providerProps, authSectionProps, mainLayoutProps, hubRouterProps, draftBannerProps } = useAppState();
  return (
    <AppProviders {...providerProps}>
      <AuthSection {...authSectionProps} />
      <MainLayout {...mainLayoutProps}>
        <DraftNightBanner {...draftBannerProps} />
        <HubRouter {...hubRouterProps} />
      </MainLayout>
    </AppProviders>
  );
}
