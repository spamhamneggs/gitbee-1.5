import { apiFetch } from "@/lib/apiFetch";

const getExploreData = (
  path: string,
  params?: Record<string, string | undefined>,
  signal?: AbortSignal
) =>
  apiFetch(path, {
    params,
    signal,
    emptyDataFallback: [],
    fallbackMessage: "Could not load data. Please try again.",
    networkErrorMessage: "Could not load data. Please try again.",
    useFallbackOnApiError: true,
  });

export const getAllCategory = (signal?: AbortSignal) =>
  getExploreData("category/all", undefined, signal);

export const getAllMajor = (signal?: AbortSignal) =>
  getExploreData("major/all", undefined, signal);

export const getAllTech = (signal?: AbortSignal) =>
  getExploreData("technology/all", undefined, signal);

export const getAllProjects = (
  search: string,
  categoryFilter: string,
  majorFilter: string,
  technologyFilter: string,
  signal?: AbortSignal
) =>
  getExploreData(
    "project/all",
    {
      search,
      categoryFilter,
      majorFilter,
      technologyFilter,
    },
    signal
  );

export const getProjectById = (id: string, signal?: AbortSignal) =>
  getExploreData("project/detail", { id }, signal);
