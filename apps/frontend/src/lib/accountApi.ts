import { apiFetch } from "@/lib/apiFetch";

export type AccountType = "student" | "staff";
export type StaffRole = "Lecturer" | "Admin" | "SCC" | "HoP";

export interface Account {
  id: number;
  name: string;
  email: string;
  binusian_id: string | null;
  created_at: string;
  student_id?: string | null;
  lecturer_code?: string | null;
  major_code?: string | null;
  major_codes?: string | null;
  role?: StaffRole;
  import_batch_id?: string | null;
  hop_major?: { id: number; name: string }[];
}

export interface AccountPage {
  items: Account[];
  total: number;
  page: number;
  pageSize: number;
}

export async function getAccounts(
  type: AccountType,
  options: {
    search?: string;
    page?: number;
    pageSize?: number;
    roleFilter?: StaffRole | "";
    signal?: AbortSignal;
  } = {},
): Promise<AccountPage> {
  const result = await apiFetch<AccountPage>(
    `user/admin/get-${type}-accounts`,
    {
      params: {
        page: options.page ?? 1,
        pageSize: options.pageSize ?? 20,
        search: options.search?.trim() || undefined,
        roleFilter:
          type === "staff" && options.roleFilter
            ? options.roleFilter
            : undefined,
      },
      cache: "no-store",
      signal: options.signal,
      fallbackMessage: "Could not fetch accounts. Please retry.",
      errorSeparator: "; ",
    },
  );
  if (!result.success) {
    throw new Error(
      result.status === 401
        ? "Your session expired. Please sign in again."
        : result.status === 403
          ? "An administrator account is required."
          : result.message,
    );
  }
  return result.data;
}
