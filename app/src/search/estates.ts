import type { Borough } from "./boroughs";
import type { Place, SearchIndex } from "./engine";

/**
 * Starter list of estates, for a phone that hasn't had the weekly places
 * file yet (a new install with no signal). Each is at OpenStreetMap's own
 * point for the estate (places build of 29 Nov 2026; they were at a road's
 * point, 80–490 m off: PM, 6 Dec). Once the places file is in, OpenStreetMap's
 * copy is found instead and these are left out, so none is listed twice.
 * Officers add their own blocks and estates on the Search tab.
 */
export const STARTER_ESTATES: { name: string; road: string; borough: Borough; lat: number; lng: number }[] = [
  { name: "Bemerton Estate", road: "Caledonian Road", borough: "Islington", lat: 51.54079, lng: -0.11886 },
  { name: "Andover Estate", road: "Hornsey Road", borough: "Islington", lat: 51.56338, lng: -0.11439 },
  { name: "Six Acres Estate", road: "Hornsey Road", borough: "Islington", lat: 51.56419, lng: -0.11075 },
  { name: "Packington Estate", road: "Packington Street", borough: "Islington", lat: 51.53513, lng: -0.09557 },
  { name: "Marquess Estate", road: "Marquess Road", borough: "Islington", lat: 51.54416, lng: -0.09279 },
  { name: "Spa Green Estate", road: "Rosebery Avenue", borough: "Islington", lat: 51.52862, lng: -0.10544 },
  { name: "Finsbury Estate", road: "Skinner Street", borough: "Islington", lat: 51.52649, lng: -0.10612 },
  { name: "Elthorne Estate", road: "Hazellville Road", borough: "Islington", lat: 51.56829, lng: -0.12846 },
  { name: "Highbury Quadrant Estate", road: "Highbury Quadrant", borough: "Islington", lat: 51.5579, lng: -0.09466 },
  { name: "Golden Lane Estate", road: "Golden Lane", borough: "City of London", lat: 51.52259, lng: -0.0961 },
  { name: "Barbican Estate", road: "Silk Street", borough: "City of London", lat: 51.51975, lng: -0.09422 },
  { name: "Middlesex Street Estate", road: "Middlesex Street", borough: "City of London", lat: 51.51586, lng: -0.07682 },
  { name: "Pembury Estate", road: "Pembury Road", borough: "Hackney", lat: 51.55105, lng: -0.05712 },
  { name: "Kingsmead Estate", road: "Kingsmead Way", borough: "Hackney", lat: 51.55212, lng: -0.03353 },
  { name: "Aylesbury Estate", road: "Thurlow Street", borough: "Southwark", lat: 51.48533, lng: -0.08608 },
  { name: "Churchill Gardens Estate", road: "Grosvenor Road", borough: "Westminster", lat: 51.48645, lng: -0.14164 },
  { name: "Lisson Green Estate", road: "Lisson Grove", borough: "Westminster", lat: 51.52618, lng: -0.16813 },
  { name: "Ocean Estate", road: "Ben Jonson Road", borough: "Tower Hamlets", lat: 51.52038, lng: -0.04206 },
  { name: "Loughborough Estate", road: "Loughborough Road", borough: "Lambeth", lat: 51.46721, lng: -0.10525 },
];

/** The starter estates the places file doesn't already have, as places. */
export function starterEstatePlaces(index: Pick<SearchIndex, "hasEstate">): Place[] {
  return STARTER_ESTATES.filter((e) => !index.hasEstate(e.name, e)).map((e) => ({ ...e, kind: "estate" as const }));
}

/**
 * Councils' estate and block names in the weekly places list
 * (server/places/extra): each dataset's Open Government Licence attribution,
 * shown in Account's data credits.
 */
export const COUNCIL_CREDITS = [
  "Contains public sector information licensed under the Open Government Licence v3.0 (London Borough of Hackney: estates).",
  "Contains public sector information licensed under the Open Government Licence v3.0 (London Borough of Barnet: blocks).",
];
