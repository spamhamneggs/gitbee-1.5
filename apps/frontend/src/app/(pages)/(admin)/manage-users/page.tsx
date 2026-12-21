"use client";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { motion, useScroll } from "framer-motion";
import { CiSearch } from "react-icons/ci";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import Link from "next/link";
import ImportCsv from "@/app/components/manage-users/ImportCsv";
import PopUpUsers from "@/app/components/manage-users/PopUpUsers";
import { getAccounts, type Account, type StaffRole } from "@/lib/accountApi";
import Loading from "@/app/components/Loading";
import PopUpConfirmation from "@/app/components/manage-users/PopUpConfirmation";
import { downloadCsvBackup } from "@/app/components/csv-import/csvExport";
import type { RemovalScope } from "@/app/components/csv-import/ScopedRemovalDialog";
import { getUserImportBatches } from "./actions";

const Page = () => {
  const staffRoles: StaffRole[] = ["Admin", "HoP", "SCC", "Lecturer"];
  const [selectedRole, setSelectedRole] = useState(0);
  const { scrollYProgress } = useScroll();
  const prevScrollYRef = useRef(0);
  const [expand, setExpand] = useState(true);
  const [search, setSearch] = useState("");
  const [users, setUsers] = useState<Account[]>([]);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const requestRef = useRef<AbortController | null>(null);
  const pageSize = 20;
  const importCsvRef = useRef<HTMLButtonElement>(null);
  const [openImportCsv, setOpenImportCsv] = useState(false);
  const updateUserRef = useRef<HTMLButtonElement | null>(null);
  const removeBatchRef = useRef<HTMLButtonElement>(null);
  const [openPopUpUsers, setOpenPopUpUsers] = useState(false);
  const [selectedUserToUpdate, setSelectedUserToUpdate] = useState<Account>();
  const [openPopUpConfirmation, setOpenPopUpConfirmation] = useState(false);
  const [lastBatchId, setLastBatchId] = useState("");
  const [serverBatches, setServerBatches] = useState<string[]>([]);
  const [notice, setNotice] = useState("");
  const [loading, setLoading] = useState(false);

  const fetchData = useCallback(async () => {
    requestRef.current?.abort();
    const controller = new AbortController();
    requestRef.current = controller;
    setLoading(true);
    setError("");
    setUsers([]);
    try {
      const roleFilter = (["Admin", "HoP", "SCC", "Lecturer"] as const)[
        selectedRole
      ];
      const result = await getAccounts(
        selectedRole === 4 ? "student" : "staff",
        {
          search,
          page,
          pageSize,
          signal: controller.signal,
          ...(roleFilter ? { roleFilter } : {}),
        },
      );
      if (!controller.signal.aborted) {
        setUsers(result.items);
        setTotal(result.total);
      }
    } catch (cause) {
      if (!controller.signal.aborted) {
        setTotal(0);
        setError(
          cause instanceof Error ? cause.message : "Could not fetch accounts.",
        );
      }
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }, [search, page, selectedRole]);

  const refreshAccounts = () => {
    setSearch("");
    setPage(1);
    setRevision((value) => value + 1);
  };

  const openRemoveBatchDialog = async () => {
    setOpenPopUpConfirmation(true);
    const result = await getUserImportBatches();
    if (result.success) {
      setServerBatches(result.data.importBatchIds ?? []);
    }
  };

  const availableBatches = useMemo(() => {
    const batches = new Set<string>();
    if (lastBatchId) batches.add(lastBatchId);
    for (const batchId of serverBatches) {
      if (batchId) batches.add(batchId);
    }
    for (const user of users) {
      if (user.import_batch_id) batches.add(user.import_batch_id);
    }
    return [...batches];
  }, [users, lastBatchId, serverBatches]);

  const handleDownloadBatchBackup = (
    scope: RemovalScope,
    rows: Record<string, unknown>[],
  ) => {
    downloadCsvBackup(
      `imported-accounts-${scope.import_batch_id ?? "batch"}.csv`,
      [
        "id",
        "student_id",
        "lecturer_code",
        "name",
        "email",
        "binusian_id",
        "role",
        "major_code",
        "major_codes",
        "import_batch_id",
        "created_at",
      ],
      rows,
    );
  };

  useEffect(() => {
    const handleScroll = (currentScrollY: number) => {
      if (currentScrollY < 0.1) setExpand(true);
      else if (currentScrollY > prevScrollYRef.current) setExpand(false);
      else if (currentScrollY < prevScrollYRef.current) setExpand(true);

      if (
        currentScrollY - prevScrollYRef.current > 0.15 ||
        currentScrollY - prevScrollYRef.current < -0.15
      ) {
        prevScrollYRef.current = currentScrollY;
      }
    };

    const mediaQuery = window.matchMedia("(max-width: 1535px)");

    const scrollListener = () => {
      if (!mediaQuery.matches) {
        scrollYProgress.onChange(handleScroll);
      }
    };

    scrollListener();

    const resizeListener = () => {
      scrollListener();
    };
    window.addEventListener("resize", resizeListener);

    return () => {
      window.removeEventListener("resize", resizeListener);
      scrollYProgress.clearListeners();
    };
  }, [scrollYProgress]);

  useEffect(() => {
    void fetchData();
    return () => requestRef.current?.abort();
  }, [fetchData, revision]);

  return (
    <motion.div className="relative flex flex-col pt-24 sm:pt-28 2xl:px-16 pb-10 bg-gray-50">
      <div className="mx-5 mb-6 flex flex-wrap items-center justify-between gap-3 sm:mx-9">
        <h1 className="font-montserrat text-2xl font-semibold text-slate-900">Manage accounts</h1>
        {process.env.NEXT_PUBLIC_DEMO === "true" && (
          <Link href="/data-demo" className="rounded text-sm text-primary-binus underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-binus">
            Open data workspace
          </Link>
        )}
      </div>
      <div
        className={`sticky ${
          expand ? "top-20 sm:top-28" : "top-7"
        } z-10 grid w-full items-start gap-3 bg-gray-50 px-5 pb-5 sm:px-9 lg:grid-cols-[minmax(14rem,1fr)_auto_auto]`}
      >
        <div className="relative flex min-h-11 w-full min-w-0 items-center">
          <CiSearch
            className="absolute ml-3 w-5 h-5 sm:w-7 sm:h-7 pr-2 border-r"
            fill="#6B7280"
          />
          <input
            type="text"
            placeholder="Search"
            value={search}
            maxLength={150}
            aria-label="Search accounts"
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            className="min-h-11 w-full rounded-lg border border-slate-200 bg-white py-2 pl-12 pr-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-binus"
          />
        </div>
        <div role="group" aria-label="Account roles" className="flex min-h-11 min-w-0 flex-wrap items-center gap-1 rounded-lg border border-slate-200 bg-white p-1">
          {[...staffRoles, "Students", "All staff"].map((label, index) => (
            <button
              key={label}
              aria-pressed={selectedRole === index}
              className={`min-h-9 whitespace-nowrap rounded-md px-2 py-1 text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-binus sm:text-sm ${selectedRole === index ? "bg-primary-binus text-white" : "text-primary-binus hover:bg-gray-50"}`}
              onClick={() => {
                setSelectedRole(index);
                setPage(1);
              }}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="flex min-w-0 items-start">
          <button
            ref={importCsvRef}
            className="min-h-11 whitespace-nowrap rounded-lg bg-primary-binus px-4 py-2.5 text-sm font-medium text-white hover:bg-primary-binus/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-binus focus-visible:ring-offset-2"
            onClick={() => setOpenImportCsv(true)}
          >
            Import CSV
          </button>
        </div>
      </div>

      <div className="mx-5 sm:mx-9 text-end mb-2">
        <button
          ref={removeBatchRef}
          type="button"
          onClick={() => void openRemoveBatchDialog()}
          className="text-sm text-red-600 hover:underline cursor-pointer"
        >
          Remove Import Batch
        </button>
      </div>
      {notice && (
        <p role="status" className="mx-5 sm:mx-9 mb-3 text-green-700">
          {notice}
        </p>
      )}
      {error && (
        <p role="alert" className="mx-5 sm:mx-9 mb-3 text-red-600">
          {error}{" "}
          <button className="underline" onClick={fetchData}>
            Retry
          </button>
        </p>
      )}
      <div className="w-auto overflow-hidden rounded-xl border border-slate-200 bg-white mx-5 sm:mx-9 ">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="text-start">No.</TableHead>
              <TableHead className="text-center">
                {selectedRole === 4 ? "Student ID" : "User Code"}
              </TableHead>
              <TableHead className="text-center">Name</TableHead>
              <TableHead className="text-center">Binusian ID</TableHead>
              <TableHead className="text-center">Email</TableHead>
              <TableHead className="text-center">Role</TableHead>
              {selectedRole == 1 && (
                <TableHead className="text-center">Major</TableHead>
              )}
              {selectedRole !== 4 && (
                <TableHead className="text-center">Action</TableHead>
              )}
            </TableRow>
          </TableHeader>
          <TableBody>
            {users.map((user, index) => (
              <TableRow key={user?.email}>
                <TableCell className="text-start font-medium">
                  {(page - 1) * pageSize + index + 1}.
                </TableCell>
                <TableCell className="text-center">
                  {selectedRole === 4 ? user.student_id : user.lecturer_code}
                </TableCell>
                <TableCell className="text-center">{user.name}</TableCell>
                <TableCell className="text-center">
                  {user.binusian_id}
                </TableCell>
                <TableCell className="text-center">{user?.email}</TableCell>
                <TableCell className="text-center">
                  {selectedRole === 4 ? "Student" : user.role}
                </TableCell>
                {selectedRole == 1 && (
                  <TableCell className="text-center">
                    {user?.hop_major?.map((major, index) => (
                      <span key={major?.id ?? major?.name}>
                        {major?.name}
                        {index + 1 < (user.hop_major?.length ?? 0) && ", "}
                      </span>
                    ))}
                  </TableCell>
                )}
                {selectedRole !== 4 && (
                  <TableCell className="text-center">
                    <button
                      className="bg-primary-binus px-2 py-1 text-white rounded-md"
                      onClick={(event) => {
                        updateUserRef.current = event.currentTarget;
                        (setOpenPopUpUsers(true),
                          setSelectedUserToUpdate(user));
                      }}
                    >
                      Update
                    </button>
                  </TableCell>
                )}
              </TableRow>
            ))}
          </TableBody>
        </Table>
        {!loading && !error && users.length === 0 && (
          <div className="w-full text-center py-5 text-gray-500">
            No Data . . .
          </div>
        )}
      </div>
      <div className="mx-5 sm:mx-9 flex justify-between items-center gap-4 py-4">
        <button
          className="disabled:opacity-40"
          disabled={loading || page <= 1}
          onClick={() => setPage((value) => value - 1)}
        >
          Previous accounts page
        </button>
        <span>
          {total} accounts · Page {page} of{" "}
          {Math.max(1, Math.ceil(total / pageSize))}
        </span>
        <button
          className="disabled:opacity-40"
          disabled={loading || page * pageSize >= total}
          onClick={() => setPage((value) => value + 1)}
        >
          Next accounts page
        </button>
      </div>
      {openImportCsv && (
        <ImportCsv
          setOpenImportCsv={setOpenImportCsv}
          fetchData={(type, report) => {
            if (report?.importBatchId) setLastBatchId(report.importBatchId);
            setSelectedRole(type === "student" ? 4 : 5);
            refreshAccounts();
          }}
          restoreFocusRef={importCsvRef}
        />
      )}
      {openPopUpUsers && (
        <PopUpUsers
          fetchData={fetchData}
          setOpenPopUpUsers={setOpenPopUpUsers}
          restoreFocusRef={updateUserRef}
          selectedUserToUpdate={selectedUserToUpdate}
        />
      )}

      {openPopUpConfirmation && (
        <PopUpConfirmation
          setOpenPopUpConfirmation={setOpenPopUpConfirmation}
          onDeleted={(deletedCount) => {
            setNotice(
              `Removed ${deletedCount} imported account${deletedCount === 1 ? "" : "s"}.`,
            );
            refreshAccounts();
          }}
          availableBatches={availableBatches}
          defaultBatchId={lastBatchId}
          onDownloadBackup={handleDownloadBatchBackup}
          restoreFocusRef={removeBatchRef}
        />
      )}
      {loading && <Loading />}
    </motion.div>
  );
};

export default Page;
