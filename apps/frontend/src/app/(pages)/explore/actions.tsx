import { apiFetch, type ApiFetchOptions } from "@/lib/apiFetch";
import type { ListPage } from "@/lib/listPage";

const getExploreData = <T = any>(
  path: string,
  params?: ApiFetchOptions["params"],
  signal?: AbortSignal,
  requireData = false
) =>
  apiFetch<T>(path, {
    params,
    signal,
    requireData,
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
  page: number,
  signal?: AbortSignal
) =>
  getExploreData<ListPage>(
    "project/all",
    {
      search,
      categoryFilter,
      majorFilter,
      technologyFilter,
      page,
      pageSize: 12,
    },
    signal,
    true
  );

export const getProjectById = (id: string, signal?: AbortSignal) =>
  getExploreData("project/detail", { id }, signal);
