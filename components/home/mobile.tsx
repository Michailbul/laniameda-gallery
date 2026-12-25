"use client";

import { ChevronLeft, Ellipsis, Home, Images, Lightbulb, Plus } from "lucide-react";
import { CoverWall, CoverWallSkeleton } from "./cover-wall";
import { FilterRow } from "./filter-controls";
import { FolderSteps, MoreFolders, StylePicker, WorldWall } from "./world-wall";
import { useHomeLeft, type HomePageProps } from "./home-shell";
import { OpenCollectionMenu, SearchField, SearchSummary, WorldTabs } from "./page-parts";
import { PlacesMenu, ProfileMenu } from "./profile-menu";

const ICONS = { home: Home, pieces: Images, inspiration: Lightbulb } as const;
const oneAcross = (width: number) => width * 0.52;
const twoAcross = (width: number) => width * 0.27;

/** The phone: the same places and parts for every version, one thumb wide. */
export function MobileHome({ model, children }: HomePageProps) {
  useHomeLeft("0px");
  const { view, root, folder } = model;
  const back = folder && root ? () => model.open(root.id) : root || view === "place" ? model.goHome : null;
  return (
    <div className="home-phone">
      <div className="home-phone-scroll" data-home-scroll>
        <header className="home-phone-top">
          <div className="home-phone-title">
            {back ? <button type="button" className="home-icon-button" aria-label="Back" onClick={back}><ChevronLeft aria-hidden /></button> : null}
            <h1>{view === "home" ? "Worlds" : model.title}</h1>
            <FolderSteps model={model} className="home-phone-steps" />
            <OpenCollectionMenu model={model} />
            <ProfileMenu model={model} />
          </div>
          <SearchField model={model} />
        </header>
        {model.picking}
        {model.notices}
        {view === "home" ? (
          <>
            {model.ready ? <CoverWall model={model} items={model.worlds} label="Worlds" rowHeight={oneAcross} gap={8} eagerCount={3} /> : <CoverWallSkeleton rows={3} perRow={1} />}
            {model.collections.length > 0 ? <h2 className="home-phone-heading">Collections</h2> : null}
            <CoverWall model={model} items={model.collections} label="Collections" rowHeight={twoAcross} gap={8} caption="under" captionHeight={38} maxRows={4} />
            <h2 className="home-phone-heading">Latest pieces</h2>
          </>
        ) : null}
        {view === "collection" ? <WorldTabs model={model} /> : null}
        {model.showFilters ? (
          <div className="home-phone-filters">
            <SearchSummary model={model} />
            <FilterRow model={model} few={view === "collection" && Boolean(folder) && (folder?.count ?? 0) <= 12 && model.filters.activeCount === 0}>
              <StylePicker model={model} />
            </FilterRow>
          </div>
        ) : null}
        {view === "collection" && model.showGroups && model.groups.length > 0 ? (
          <WorldWall key={folder?.id ?? root?.id ?? "none"} model={model} groups={model.groups} phone />
        ) : null}
        {children}
        {view === "collection" ? <MoreFolders model={model} phone /> : null}
      </div>
      <nav className="home-phone-bar" aria-label="Main">
        {model.main.slice(0, 2).map((place) => <BarButton key={place.key} place={place} />)}
        <button type="button" className="home-phone-add" onClick={model.addPieces} aria-label="Add pieces"><Plus aria-hidden /></button>
        {model.main.slice(2, 3).map((place) => <BarButton key={place.key} place={place} />)}
        <PlacesMenu label="More pages" places={[...model.library, ...model.tools]} align="end" className="home-phone-item"><Ellipsis aria-hidden />More</PlacesMenu>
      </nav>
    </div>
  );
}

function BarButton({ place }: { place: HomePageProps["model"]["main"][number] }) {
  const Icon = ICONS[place.key as keyof typeof ICONS] ?? place.icon;
  return <button type="button" className="home-phone-item" aria-current={place.active ? "page" : undefined} onClick={place.onOpen}><Icon aria-hidden />{place.label}</button>;
}
