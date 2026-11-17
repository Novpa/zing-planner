"use client";

import type { Feature } from "@orbit/shared";
import { useMe } from "./auth";

/** The signed-in person's company (name, logo, features). */
export const useCompany = () => useMe().data?.company;

/** Whether the company has this feature on. False until "me" has loaded, so switched-off parts never flash in or call the API. */
export function useFeature(feature: Feature) {
  return !!useCompany()?.features.includes(feature);
}
